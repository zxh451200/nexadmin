package website

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"nexadmin/core"
	"nexadmin/core/response"
	pi18n "nexadmin/pkg/i18n"
	"nexadmin/pkg/idgen"
)

// ---- 公开页数据装配 ----

// SiteData 汇总渲染官网所需的全部启用内容。
type SiteData struct {
	Setting    *Setting
	Navs       []Nav // 已组好的导航树：父级不可见的节点连同子树已丢弃
	FooterNavs []Nav // 页脚导航树：顶级项 = 一列（标题），子项 = 该列链接
	Features   []Feature
	Posts      []Post // 最新已发布新闻（首页取 3 条，列表页取 20 条）
}

func (s *Service) SiteData(ctx context.Context, postLimit int, lang string) (*SiteData, error) {
	setting, err := s.Settings(ctx)
	if err != nil {
		return nil, err
	}
	setting.localize(lang)
	var navs []Nav
	if err := s.db.WithContext(ctx).Where("enabled = ?", true).Order("sort, id").Find(&navs).Error; err != nil {
		return nil, err
	}
	// 历史数据里可能有裸路径或后台路由（保存早于校验），公开站不渲染官网服务不了的链接。
	kept := navs[:0]
	for _, n := range navs {
		if navHrefValid(n.Href) {
			kept = append(kept, n)
		}
	}
	navs = kept
	for i := range navs {
		navs[i].localize(lang)
	}
	// Navs 是树：父级不可见的节点整棵丢弃，模板只按一级遍历。
	// 页头与页脚各建一棵：position 认定统一走 navPositionOf，历史空值归到页头。
	header := make([]Nav, 0, len(navs))
	footer := make([]Nav, 0, 8)
	for _, n := range navs {
		if navPositionOf(n.Position) == NavPositionFooter {
			footer = append(footer, n)
			continue
		}
		header = append(header, n)
	}
	navs = buildNavTree(header)
	footerNavs := buildNavTree(footer)
	var features []Feature
	if err := s.db.WithContext(ctx).Where("enabled = ?", true).Order("sort, id").Find(&features).Error; err != nil {
		return nil, err
	}
	for i := range features {
		features[i].localize(lang)
	}
	var posts []Post
	// 按语言发布不是 SQL 谓词，只能先取一个有界窗口再在 Go 里筛。
	// 多取一些，保证筛完仍够 postLimit 条（数据充足时），也不会漏掉整页。
	window := postLimit
	if len(Languages()) > 1 {
		window = postLimit * 4
		if window < 60 {
			window = 60
		}
	}
	if err := livePostTx(s.db.WithContext(ctx)).Order("pinned DESC, published_at DESC").Limit(window).Find(&posts).Error; err != nil {
		return nil, err
	}
	if len(Languages()) > 1 {
		kept := make([]Post, 0, postLimit)
		for _, p := range posts {
			if !pi18n.Published(p.Published, p.PublishedJSON, lang, siteLocales{}) {
				continue
			}
			kept = append(kept, p)
			if len(kept) == postLimit {
				break
			}
		}
		posts = kept
	}
	for i := range posts {
		posts[i].localize(lang)
	}
	return &SiteData{Setting: setting, Navs: navs, FooterNavs: footerNavs, Features: features, Posts: posts}, nil
}

// PublishedPostBy 取一篇已发布的新闻；未发布或不存在返回 gorm.ErrRecordNotFound。
func (s *Service) PublishedPostBy(ctx context.Context, slug, lang string) (*Post, error) {
	var row Post
	err := livePostTx(s.db.WithContext(ctx)).Preload("Categories").Preload("Tags").Where("slug = ?", slug).First(&row).Error
	if err != nil {
		return &row, err
	}
	// 整行已发布不等于每种语言都已发布：该语言未发布就当作不存在，让它走 404，
	// 而不是把一篇中文页挂在 /ja/ 下面。
	if !pi18n.Published(row.Published, row.PublishedJSON, lang, siteLocales{}) {
		return nil, gorm.ErrRecordNotFound
	}
	row.localize(lang)
	// 详情里的分类徽标走 Preload，单独本地化，别让英文页挂着中文栏目名。
	for i := range row.Categories {
		row.Categories[i].localize(lang)
	}
	// 浏览量自增：非致命，计数失败不影响渲染（预览令牌的草稿访问不计）。
	_ = s.db.WithContext(ctx).Model(&Post{}).Where("id = ?", int64(row.ID)).
		UpdateColumn("views", gorm.Expr("views + 1")).Error
	return &row, nil
}

// livePostTx 是公开端新闻的上线条件：整篇已发布，且发布时间不在未来。
// 定时发布（published_at 设为未来时间）到点才对访客可见，管理端不受影响。
func livePostTx(tx *gorm.DB) *gorm.DB {
	return tx.Where("published = ? AND (published_at IS NULL OR published_at <= ?)", true, time.Now().UTC())
}

// newsPageCap 是公开新闻列表一次参与排序的行数上限：按语言发布不是 SQL 谓词，
// 只能先取有界窗口再在 Go 里筛，窗口给到两千行对官网新闻足够，也不会全表捞。
const newsPageCap = 2000

// PublishedPostsPage 是公开新闻列表的分页查询：返回该语言已上线的新闻与总数。
// 窗口内先按语言与发布时间筛出真实集合再切片取页，总数是筛完的准确值。
// term 非空时先按栏目/标签收窄，keyword 是站内检索词（空 = 不检索），两者可叠加且都在分页前生效。
func (s *Service) PublishedPostsPage(ctx context.Context, lang string, term termFilter, keyword string, page, pageSize int) ([]Post, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 20
	}
	windowTx := livePostTx(s.db.WithContext(ctx))
	switch term.Kind {
	case "category":
		windowTx = windowTx.Where("id IN (SELECT pc.post_id FROM plg_website_post_category pc JOIN plg_website_category wc ON wc.id = pc.category_id WHERE wc.slug = ?)", term.Slug)
	case "tag":
		windowTx = windowTx.Where("id IN (SELECT pt.post_id FROM plg_website_post_tag pt JOIN plg_website_tag wt ON wt.id = pt.tag_id WHERE wt.slug = ?)", term.Slug)
	}
	// 检索范围覆盖标题 / 摘要 / 译文（i18n_json 一并 LIKE，与产品检索 PublishedProductsPage 同口径）：
	// 两侧 LOWER 折叠大小写，PG 上大写词也能命中；全部走占位参数，不拼用户输入进 SQL。
	if kw := strings.TrimSpace(keyword); kw != "" {
		like := "%" + kw + "%"
		windowTx = windowTx.Where(
			"LOWER(title) LIKE LOWER(?) OR LOWER(summary) LIKE LOWER(?) OR LOWER(i18n_json) LIKE LOWER(?)",
			like, like, like)
	}
	var window []Post
	if err := windowTx.
		Select("id", "published_json").Order("pinned DESC, published_at DESC, id DESC").
		Limit(newsPageCap).Find(&window).Error; err != nil {
		return nil, 0, err
	}
	ids := make([]int64, 0, len(window))
	for _, p := range window {
		if len(Languages()) > 1 && !pi18n.Published(true, p.PublishedJSON, lang, siteLocales{}) {
			continue
		}
		ids = append(ids, int64(p.ID))
	}
	total := int64(len(ids))
	start := (page - 1) * pageSize
	if start >= len(ids) {
		return nil, total, nil
	}
	end := start + pageSize
	if end > len(ids) {
		end = len(ids)
	}
	pageIDs := ids[start:end]
	var rows []Post
	if err := s.db.WithContext(ctx).Preload("Categories").Preload("Tags").Where("id IN ?", pageIDs).
		Order("published_at DESC, id DESC").Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	for i := range rows {
		rows[i].localize(lang)
	}
	return rows, total, nil
}

// PublishedPageBy 取一篇已发布的自定义页。
func (s *Service) PublishedPageBy(ctx context.Context, slug, lang string) (*Page, error) {
	var row Page
	err := s.db.WithContext(ctx).Where("slug = ? AND published = ?", slug, true).First(&row).Error
	if err != nil {
		return &row, err
	}
	if !pi18n.Published(row.Published, row.PublishedJSON, lang, siteLocales{}) {
		return nil, gorm.ErrRecordNotFound
	}
	row.localize(lang)
	return &row, nil
}

// ---- 媒体（logo / 封面小图） ----

// 媒体图片以字节直接存进 plg_website_media 表，所以 mediaHardMaxMB 是硬顶：
// 系统参数与 config.yaml 只能把上限调到它之下，不能把数据库当对象存储。
const (
	mediaDefaultMaxMB = 2.0
	mediaHardMaxMB    = 5.0
)

// mediaImageTypes 是内置位图白名单：svg 可携带脚本，不当图片存储。
// 清单由代码持有并下发给前端，提示文案与文件选择器都跟着它走，不再各处手抄。
var mediaImageTypes = []struct {
	mime, label string
}{
	{"image/png", "PNG"},
	{"image/jpeg", "JPEG"},
	{"image/webp", "WebP"},
	{"image/gif", "GIF"},
}

// MediaLimits 是媒体上传的生效限制，前端按它渲染 accept 与提示文案。
type MediaLimits struct {
	MaxMB    float64  `json:"maxMb"`
	MaxBytes int      `json:"maxBytes"`
	Mimes    []string `json:"mimes"`
	Labels   []string `json:"labels"`
}

// Text 是上限的人话写法：2MB / 2.5MB（去掉小数尾巴）。
func (l MediaLimits) Text() string {
	return strconv.FormatFloat(l.MaxMB, 'f', -1, 64) + "MB"
}

// TypesText 是类型清单的人话写法：PNG / JPEG / WebP / GIF。
func (l MediaLimits) TypesText() string { return strings.Join(l.Labels, " / ") }

func (l MediaLimits) allows(mime string) bool {
	for _, m := range l.Mimes {
		if m == mime {
			return true
		}
	}
	return false
}

// MediaLimits 返回当前生效的媒体上传限制。大小：系统参数「上传限制」> config.yaml 的
// upload.max_size_image_mb > 内置默认，最后截到 mediaHardMaxMB；类型：位图白名单，由代码持有。
func (s *Service) MediaLimits(ctx context.Context) MediaLimits {
	mb := s.cfgImageMaxMB
	if l, ok := core.UploadLimitsFromSettings(ctx); ok && l.MaxImageMB > 0 {
		mb = l.MaxImageMB
	}
	if mb <= 0 {
		mb = mediaDefaultMaxMB
	}
	lim := MediaLimits{MaxMB: min(mb, mediaHardMaxMB)}
	lim.MaxBytes = int(lim.MaxMB * 1024 * 1024)
	for _, t := range mediaImageTypes {
		lim.Mimes = append(lim.Mimes, t.mime)
		lim.Labels = append(lim.Labels, t.label)
	}
	return lim
}

// WebsiteLimits 是官网管理页要用到的全部生效上限：图片上传、页脚两个列表、导航层级、新闻标签数。
// 这些数字原本在 Go、前端常量与语言包里各写一份，改一处就漂；这里收成一份，前端只消费。
type WebsiteLimits struct {
	Media       MediaLimits `json:"media"`
	SocialMax   int         `json:"socialMax"`
	FriendMax   int         `json:"friendMax"`
	NavMaxDepth int         `json:"navMaxDepth"`
	PostTagsMax int         `json:"postTagsMax"`
}

// WebsiteLimits 汇总生效上限：图片大小随系统参数变化，其余取代码内的常量。
func (s *Service) WebsiteLimits(ctx context.Context) WebsiteLimits {
	return WebsiteLimits{
		Media: s.MediaLimits(ctx), SocialMax: maxSocialLinks, FriendMax: maxFriendLinks,
		NavMaxDepth: navMaxDepth, PostTagsMax: maxTagsPerPost,
	}
}

// SaveMedia 校验并保存一张小图，返回可公开访问的 URL 路径。
// 类型按内容嗅探判定（http.DetectContentType），不信任扩展名。
func (s *Service) SaveMedia(ctx context.Context, data []byte) (*Media, error) {
	lim := s.MediaLimits(ctx)
	if len(data) == 0 {
		return nil, response.BadRequest("website.file_empty")
	}
	if len(data) > lim.MaxBytes {
		return nil, response.BadRequest("website.image_too_large", lim.Text())
	}
	mime := http.DetectContentType(data)
	if !lim.allows(mime) {
		return nil, response.BadRequest("website.image_type_unsupported", lim.TypesText())
	}
	m := Media{Mime: mime, Size: len(data), Data: data}
	if err := s.db.WithContext(ctx).Create(&m).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

// MediaByID 取一个媒体文件（含内容）。
func (s *Service) MediaByID(ctx context.Context, id idgen.ID) (*Media, error) {
	var m Media
	if err := s.db.WithContext(ctx).First(&m, "id = ?", int64(id)).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

// ---- sitemap ----

// SitemapEntry 是一条 sitemap 记录；Loc 是站内路径，Lastmod 可空。
type SitemapEntry struct {
	Loc     string
	Lastmod *time.Time
	// Locales 是该 URL 已发布的语言码；nil = 语言完备（首页、列表、文档这类不随内容缺译的页）。
	// 内容页必须给出，否则 sitemap 会为未发布的语言生成一条其实 404 的 alternate。
	Locales []string
}

// visibleLocales 把 Locales 还原成配置顺序的 Language 列表；nil 表示不过滤。
func (e SitemapEntry) visibleLocales(all []Language) []Language {
	if e.Locales == nil {
		return all
	}
	set := make(map[string]bool, len(e.Locales))
	for _, c := range e.Locales {
		set[c] = true
	}
	out := make([]Language, 0, len(e.Locales))
	for _, l := range all {
		if set[l.Code] {
			out = append(out, l)
		}
	}
	return out
}

// publishedLocales 汇总这条内容实际已发布的语言码。
func publishedLocales(published bool, publishedJSON string) []string {
	vis := visibleLanguages(published, publishedJSON)
	codes := make([]string, 0, len(vis))
	for _, l := range vis {
		codes = append(codes, l.Code)
	}
	return codes
}

// SitemapEntries 汇总官网全部已发布页面（首页、新闻列表、新闻、产品列表、产品、自定义页）。
func (s *Service) SitemapEntries(ctx context.Context) ([]SitemapEntry, error) {
	out := []SitemapEntry{{Loc: "/"}, {Loc: "/news"}, {Loc: "/products"}, {Loc: "/faq"}}
	var posts []Post
	// noindex 的新闻不进 sitemap（<meta robots> 已拒绝收录，list 里再给条目只会浪费抓取配额）。
	// published 是 publishedLocales 判定语言可见性的整行开关，必须随 Select 取出：
	// 漏掉它会让 p.Published 为零值 false，内容页的所有语言都被判未发布，
	// sitemap 只剩 x-default，与详情页 HTML 的 hreflang 标注冲突（Google 会忽略）。
	if err := livePostTx(s.db.WithContext(ctx)).Where("noindex = ?", false).
		Select("slug", "published", "published_at", "updated_at", "published_json").Order("published_at DESC").Limit(1000).Find(&posts).Error; err != nil {
		return nil, err
	}
	for _, p := range posts {
		e := SitemapEntry{Loc: "/news/" + p.Slug, Lastmod: p.PublishedAt, Locales: publishedLocales(p.Published, p.PublishedJSON)}
		if e.Lastmod == nil {
			e.Lastmod = &p.UpdatedAt
		}
		out = append(out, e)
	}
	var pages []Page
	// noindex 的页面同理：不进 sitemap，避免与 meta robots 打架。
	// published 同新闻：publishedLocales 要用它判定语言可见性，Select 漏取会导致内容页只剩 x-default。
	if err := s.db.WithContext(ctx).Where("published = ? AND noindex = ?", true, false).
		Select("slug", "published", "updated_at", "published_json").Order("updated_at DESC").Limit(1000).Find(&pages).Error; err != nil {
		return nil, err
	}
	for _, p := range pages {
		out = append(out, SitemapEntry{
			Loc: "/p/" + p.Slug, Lastmod: &p.UpdatedAt,
			Locales: publishedLocales(p.Published, p.PublishedJSON),
		})
	}
	// 产品与新闻同口径：noindex 的不进 sitemap，避免与 meta robots 打架。
	products, err := s.publishedProductSitemapEntries(ctx)
	if err != nil {
		return nil, err
	}
	for _, p := range products {
		lastmod := p.UpdatedAt
		out = append(out, SitemapEntry{
			Loc: "/products/" + p.Slug, Lastmod: &lastmod,
			Locales: publishedLocales(p.Published(), p.PublishedJSON),
		})
	}
	return out, nil
}

// SitemapLink 是 /sitemap 页里的一条链接：给访客看的标题 + 站内路径。
type SitemapLink struct {
	Label string
	Href  string
}

// SitemapGroup 是 /sitemap 页的一组链接（产品 / 新闻 / 独立页各一组）。
// Key 是分组标识（products / news / pages），标题由处理器按站点语言翻译后填入 Title。
// Links 是站点地图上平铺的那几条（最多 sitemapGroupPreview 条）；MoreHref 是该栏列表页的
// 站内路径，模板据此在末尾放一行「查看全部」——几千条内容也不能靠往一页里塞。
type SitemapGroup struct {
	Key      string
	Title    string
	Links    []SitemapLink
	MoreHref string
}

// sitemapGroupCap 是每组最多取多少条：站点地图只展示最新若干条，取 200 条足够判断
// 「还有更多」，再多也没有意义；完整 URL 清单由 /sitemap.xml 承担。
const sitemapGroupCap = 200

// sitemapGroupPreview 是每组在站点地图上平铺的条数。站点地图是「地图」不是「清单」：
// 几百上千条全铺开，那一列会变成一根长柱、同排其它栏目旁边留一大片空白，页脚被推到很远；
// 末尾给一行「查看全部」跳到栏目列表（那里有分页与筛选），页高与内容量就脱钩了。
const sitemapGroupPreview = 12

// newSitemapGroup 按预览阈值截断。moreHref 为空表示该组没有列表页可跳（独立页面），
// 这种组整列照列，不截断也不留「查看全部」——截了就没地方看剩下的了。
func newSitemapGroup(key string, links []SitemapLink, moreHref string) SitemapGroup {
	g := SitemapGroup{Key: key, Links: links, MoreHref: moreHref}
	if moreHref != "" && len(links) > sitemapGroupPreview {
		g.Links = links[:sitemapGroupPreview]
	}
	return g
}

// SitemapGroups 汇总 /sitemap 页要展示的已发布内容，标题按 lang 取译文。
// 口径与 /sitemap.xml 一致：未发布、noindex、定时未到的都不出现在站点地图里，
// 否则「给访客的索引」会点进 404 或 meta robots 明确拒绝收录的页面。
func (s *Service) SitemapGroups(ctx context.Context, lang string) ([]SitemapGroup, error) {
	// 该语言是否真的发布了这一条：多语言站点里「中文已发、英文没译」的内容
	// 挂到英文站地图上，点进去是 404。
	visible := func(published bool, publishedJSON string) bool {
		for _, l := range visibleLanguages(published, publishedJSON) {
			if l.Code == lang {
				return true
			}
		}
		return false
	}
	groups := make([]SitemapGroup, 0, 3)
	var err error
	if groups, err = s.sitemapProducts(ctx, lang, visible, groups); err != nil {
		return nil, err
	}
	if groups, err = s.sitemapPosts(ctx, lang, visible, groups); err != nil {
		return nil, err
	}
	return s.sitemapPages(ctx, lang, visible, groups)
}

func (s *Service) sitemapProducts(ctx context.Context, lang string, visible func(bool, string) bool, groups []SitemapGroup) ([]SitemapGroup, error) {
	var rows []Product
	if err := s.db.WithContext(ctx).Model(&Product{}).
		Where("status = ? AND noindex = ?", ProductOnline, false).
		// status 必须一起取：Published() 判的是 status == online，漏选会让整组产品
		// 被判成未发布，站点地图里产品栏目直接消失。
		Select("slug", "title", "i18n_json", "status", "published_json").
		Order("updated_at DESC, id DESC").Limit(sitemapGroupCap).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	links := make([]SitemapLink, 0, len(rows))
	for i := range rows {
		if !visible(rows[i].Published(), rows[i].PublishedJSON) {
			continue
		}
		rows[i].localize(lang)
		links = append(links, SitemapLink{Label: rows[i].Title, Href: "/products/" + rows[i].Slug})
	}
	if len(links) == 0 {
		return groups, nil
	}
	return append(groups, newSitemapGroup("products", links, "/products")), nil
}

func (s *Service) sitemapPosts(ctx context.Context, lang string, visible func(bool, string) bool, groups []SitemapGroup) ([]SitemapGroup, error) {
	var rows []Post
	if err := livePostTx(s.db.WithContext(ctx)).Where("noindex = ?", false).
		Select("slug", "title", "i18n_json", "published", "published_json").
		Order("published_at DESC, id DESC").Limit(sitemapGroupCap).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	links := make([]SitemapLink, 0, len(rows))
	for i := range rows {
		if !visible(rows[i].Published, rows[i].PublishedJSON) {
			continue
		}
		rows[i].localize(lang)
		links = append(links, SitemapLink{Label: rows[i].Title, Href: "/news/" + rows[i].Slug})
	}
	if len(links) == 0 {
		return groups, nil
	}
	return append(groups, newSitemapGroup("news", links, "/news")), nil
}

func (s *Service) sitemapPages(ctx context.Context, lang string, visible func(bool, string) bool, groups []SitemapGroup) ([]SitemapGroup, error) {
	var rows []Page
	if err := s.db.WithContext(ctx).Model(&Page{}).
		Where("published = ? AND noindex = ?", true, false).
		Select("slug", "title", "i18n_json", "published", "published_json").
		Order("CASE WHEN sort > 0 THEN 0 ELSE 1 END, sort ASC, updated_at DESC").
		Limit(sitemapGroupCap).Find(&rows).Error; err != nil {
		return nil, err
	}
	links := make([]SitemapLink, 0, len(rows))
	for i := range rows {
		if !visible(rows[i].Published, rows[i].PublishedJSON) {
			continue
		}
		rows[i].localize(lang)
		links = append(links, SitemapLink{Label: rows[i].Title, Href: "/p/" + rows[i].Slug})
	}
	if len(links) == 0 {
		return groups, nil
	}
	return append(groups, newSitemapGroup("pages", links, "")), nil
}
