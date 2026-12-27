package website

import (
	"context"
	"encoding/json"
	"errors"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"nexadmin/core/cache"
	"nexadmin/core/response"
	"nexadmin/core/storage"
	pi18n "nexadmin/pkg/i18n"
	"nexadmin/pkg/idgen"
)

// Service 是官网内容业务层：站点设置（单行）、导航、特性、页面、新闻的 CRUD 与公开页数据装配。
type Service struct {
	db *gorm.DB
	// cfgImageMaxMB 是 config.yaml 的 upload.max_size_image_mb（<=0 = 未配），由模块注册时登记，
	// 系统参数「上传限制」没设时用它兜底。
	cfgImageMaxMB float64
	// cache 是共享缓存（阿里类目树等外部数据）；nil 时直连不缓存。
	cache cache.Cache
	// store 是询盘附件的对象存储；nil 表示未装配（上传接口回 503，其余功能不受影响）。
	store storage.Storage
}

func NewService(db *gorm.DB) *Service { return &Service{db: db} }

// SetCache 登记共享缓存（可选）。
func (s *Service) SetCache(c cache.Cache) { s.cache = c }

// SetStorage 登记询盘附件的对象存储（可选，见 plugin.go 的 storage.New）。
func (s *Service) SetStorage(st storage.Storage) { s.store = st }

// Storage 返回已装配的附件存储；nil = 附件功能未启用。
func (s *Service) Storage() storage.Storage { return s.store }

// SetConfigImageMaxMB 登记 config.yaml 的图片大小上限（MB）作为媒体上传的兜底值。
func (s *Service) SetConfigImageMaxMB(mb int) { s.cfgImageMaxMB = float64(mb) }

// slugReg 允许小写字母、数字、连字符。
var slugReg = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// reservedSlugs 只保留插件自己的路由段（/news、/products、/p）。页面、新闻与产品分别挂在
// /p/:slug、/news/:slug 与 /products/:slug 下，天然带命名空间，不会与后台 SPA 路径
// （/about、/system 等）冲突，因此后台路径不必保留——about、login-guide 这类自然 slug 都允许。
var reservedSlugs = map[string]bool{"news": true, "p": true, "products": true}

// ValidateSlug 校验 slug 合法且不占用本插件的路由段。
func ValidateSlug(s string) error {
	s = strings.TrimSpace(s)
	if !slugReg.MatchString(s) {
		return response.BadRequest("website.slug_invalid")
	}
	if reservedSlugs[s] || strings.HasPrefix(s, "-") || strings.HasSuffix(s, "-") {
		return response.BadRequest("website.slug_reserved", s)
	}
	return nil
}

func trimLen(s string, max int) string {
	s = strings.TrimSpace(s)
	return s[:min(len(s), max)]
}

// trimRunes 按字符限长：trimLen 按字节切会把中文切出半个码点，用户投稿必须按字符截断。
func trimRunes(s string, max int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// ---- 页脚列表（社交图标 / 友情链接） ----

const (
	maxSocialLinks = 12
	maxFriendLinks = 20
)

// socialPlatforms 是页脚社交图标的可选值，必须与 render.go 的 socialIconPaths 键一致（有测试兜底）。
var socialPlatforms = []string{
	"github", "x", "linkedin", "youtube", "instagram", "facebook", "discord", "telegram",
	"whatsapp", "reddit", "tiktok", "twitch", "mastodon", "wechat", "weibo", "bilibili", "rss", "mail",
}

func validSocialPlatform(p string) bool {
	for _, v := range socialPlatforms {
		if v == p {
			return true
		}
	}
	return false
}

// footerURLValid：页脚链接只能是站内路径/锚点或 http(s) 外部地址；社交还允许 mailto。
func footerURLValid(raw string, allowMailto bool) bool {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "#") {
		return true
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
		return u.Host != ""
	case "mailto":
		return allowMailto && (u.Opaque != "" || u.Path != "")
	case "":
		return strings.HasPrefix(u.Path, "/") || strings.HasPrefix(u.Path, "#")
	}
	return false
}

// parseSocials / parseFriendLinks 读库里的 JSON 文本；脏数据当作空列表，不能让页脚整页挂掉。
func parseSocials(raw string) []SocialLink {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []SocialLink
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

func parseFriendLinks(raw string) []FriendLink {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []FriendLink
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

func normalizeSocials(in []SocialLink) (string, error) {
	out := make([]SocialLink, 0, len(in))
	for _, s := range in {
		p, u := strings.TrimSpace(s.Platform), strings.TrimSpace(s.URL)
		if p == "" && u == "" {
			continue
		}
		if !validSocialPlatform(p) || !footerURLValid(u, true) {
			return "", response.BadRequest("website.social_invalid")
		}
		out = append(out, SocialLink{Platform: p, URL: u})
	}
	if len(out) > maxSocialLinks {
		return "", response.BadRequest("website.social_too_many", maxSocialLinks)
	}
	b, err := json.Marshal(out)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func normalizeFriendLinks(in []FriendLink) (string, error) {
	out := make([]FriendLink, 0, len(in))
	for _, l := range in {
		name, u := trimRunes(l.Name, 64), strings.TrimSpace(l.URL)
		if name == "" && u == "" {
			continue
		}
		if name == "" || !footerURLValid(u, false) {
			return "", response.BadRequest("website.friend_link_invalid")
		}
		out = append(out, FriendLink{Name: name, URL: u})
	}
	if len(out) > maxFriendLinks {
		return "", response.BadRequest("website.friend_link_too_many", maxFriendLinks)
	}
	b, err := json.Marshal(out)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// settingView 是管理端设置响应：两个 JSON 文本列展开成数组，前端不用二次解析。
type settingView struct {
	Setting
	Socials     []SocialLink `json:"socials"`
	FriendLinks []FriendLink `json:"friendLinks"`
	Offices     []Office     `json:"offices"`
}

func newSettingView(row *Setting) settingView {
	return settingView{
		Setting:     *row,
		Socials:     parseSocials(row.SocialsJSON),
		FriendLinks: parseFriendLinks(row.FriendLinksJSON),
		Offices:     parseOffices(row.OfficesJSON),
	}
}

// normalizeOffices 清洗办公地点列表：trim、上限 10 个、坐标钳到合法范围；
// 名称与地址全空的行直接丢弃。
func normalizeOffices(in []Office) ([]Office, error) {
	const maxOffices = 10
	out := make([]Office, 0, len(in))
	for _, o := range in {
		o.Name = strings.TrimSpace(o.Name)
		o.Address = strings.TrimSpace(o.Address)
		if o.Name == "" && o.Address == "" {
			continue
		}
		if o.Name == "" {
			return nil, response.BadRequest("website.office_name_required")
		}
		if o.Lat < -90 || o.Lat > 90 || o.Lng < -180 || o.Lng > 180 {
			return nil, response.BadRequest("website.office_coords_invalid")
		}
		if !o.HasCoords() {
			o.Lat, o.Lng = 0, 0
		}
		o.Address = trimLen(o.Address, 300)
		out = append(out, o)
	}
	if len(out) > maxOffices {
		return nil, response.BadRequest("website.office_too_many", maxOffices)
	}
	return out, nil
}

// parseOffices 从 JSON 文本解析办公地点（坏数据当空，不让一条脏 JSON 挡住渲染）。
func parseOffices(raw string) []Office {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []Office
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

// ---- 站点设置（单行） ----

// Settings 读取站点设置；行不存在时（如迁移后未 seed）现场补一行默认值。
func (s *Service) Settings(ctx context.Context) (*Setting, error) {
	var row Setting
	err := s.db.WithContext(ctx).Order("id").First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		row = defaultSetting()
		if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
			return nil, err
		}
		return &row, nil
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// SaveSettings 更新单行设置。
func (s *Service) SaveSettings(ctx context.Context, f SettingForm) (*Setting, error) {
	row, err := s.Settings(ctx)
	if err != nil {
		return nil, err
	}
	if f.UpdatedAt != nil && !row.UpdatedAt.Equal(*f.UpdatedAt) {
		return nil, response.Conflict("website.settings_conflict")
	}
	row.SiteName = trimLen(f.SiteName, 64)
	row.SiteDesc = trimLen(f.SiteDesc, 300)
	row.LogoURL = trimLen(f.LogoURL, 255)
	row.HomeTitle = trimLen(f.HomeTitle, 200)
	row.HomeSubtitle = trimLen(f.HomeSubtitle, 500)
	row.HomeCTALabel = trimLen(f.HomeCTALabel, 64)
	row.HomeCTAHref = trimLen(f.HomeCTAHref, 255)
	row.SeoKeywords = trimLen(f.SeoKeywords, 300)
	// SiteOrigin 存规范域名：剥尾部斜杠；非空必须以 http(s):// 开头，防止手滑写成裸域名
	// 导致拼出的绝对地址变成 https://https://www.x.com/...
	row.SiteOrigin = strings.TrimSuffix(strings.TrimSpace(f.SiteOrigin), "/")
	if row.SiteOrigin != "" && !strings.HasPrefix(row.SiteOrigin, "http://") && !strings.HasPrefix(row.SiteOrigin, "https://") {
		return nil, response.BadRequest("website.site_origin_invalid")
	}
	row.ContactEmail = trimLen(f.ContactEmail, 128)
	row.ContactPhone = trimLen(f.ContactPhone, 64)
	row.QRCodeURL = trimLen(f.QRCodeURL, 255)
	row.QRCodeCaption = trimLen(f.QRCodeCaption, 128)
	row.ICP = trimLen(f.ICP, 128)
	row.FooterNote = trimLen(f.FooterNote, 300)
	if row.QRCodeURL != "" && !footerURLValid(row.QRCodeURL, false) {
		return nil, response.BadRequest("website.qr_url_invalid")
	}
	row.FaviconURL = trimLen(f.FaviconURL, 255)
	row.OgImageURL = trimLen(f.OgImageURL, 255)
	if row.FaviconURL != "" && !footerURLValid(row.FaviconURL, false) {
		return nil, response.BadRequest("website.url_invalid")
	}
	if row.OgImageURL != "" && !footerURLValid(row.OgImageURL, false) {
		return nil, response.BadRequest("website.url_invalid")
	}
	// head 注入限长：统计脚本几十行足够，超长多半是误把整页代码粘进来
	row.HeadCode = trimLen(f.HeadCode, 5000)
	row.TitleSuffix = trimLen(f.TitleSuffix, 100)
	row.HeroImageURL = trimLen(f.HeroImageURL, 500)
	row.HeroImageDarkURL = trimLen(f.HeroImageDarkURL, 500)
	for _, u := range []string{row.HeroImageURL, row.HeroImageDarkURL} {
		if u != "" && !footerURLValid(u, false) {
			return nil, response.BadRequest("website.url_invalid")
		}
	}
	// robots 允许运营整段覆盖（如禁爬某目录、加多条 User-agent）；限长防误粘整页文本。
	row.RobotsTxt = trimLen(f.RobotsTxt, 5000)
	// 设为首页只存 slug 不存 ID：页面被删时首页自动回退内置首页，不留悬空引用。
	// 校验只要求页面存在（草稿也行——发布后首页即生效）；下线后在首页自动回退，不用改设置。
	row.HomeSlug = trimLen(f.HomeSlug, 64)
	if row.HomeSlug != "" {
		var n int64
		if err := s.db.WithContext(ctx).Model(&Page{}).Where("slug = ?", row.HomeSlug).Count(&n).Error; err != nil {
			return nil, err
		}
		if n == 0 {
			return nil, response.BadRequest("website.home_slug_missing")
		}
	}
	// 主题只存 id：主题插件被卸载时渲染自动回退 default（站点不断线），
	// 保存时校验当前进程里已注册，防止手滑把名字敲错导致设置「看起来生效其实没换」。
	row.Theme = trimLen(f.Theme, 64)
	if !themeRegistered(row.Theme) {
		return nil, response.BadRequest("website.theme_not_found")
	}
	// 官网默认语言：空 / auto = 跟随浏览器语言协商；具体 code = 该语言占根路径。
	// 只认当前清单里的启用语言，敲错码比存进去等重启才发现强。
	row.DefaultLang = trimLen(f.DefaultLang, 16)
	if row.DefaultLang != "" && row.DefaultLang != "auto" {
		if _, ok := LanguageByCode(row.DefaultLang); !ok {
			return nil, response.BadRequest("website.default_lang_invalid")
		}
	}
	// 展示币种与汇率表（对标阿里「语言-币种」）：normalizeCurrencySetting 校验
	// 汇率 JSON 结构；表非空时默认币种可空（停用），非空则必须在表内。
	// 表为空时两者一起清空。
	defCur, ratesJSON, cerr := normalizeCurrencySetting(f.DefaultCurrency, f.CurrencyRates)
	if cerr != nil {
		return nil, cerr
	}
	row.DefaultCurrency, row.CurrencyRatesJSON = defCur, ratesJSON
	socials, err := normalizeSocials(f.Socials)
	if err != nil {
		return nil, err
	}
	friends, err := normalizeFriendLinks(f.FriendLinks)
	if err != nil {
		return nil, err
	}
	row.SocialsJSON, row.FriendLinksJSON = socials, friends
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, settingI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.I18nJSON = i18n
	if f.MarketEnabled != nil {
		row.MarketEnabled = *f.MarketEnabled
	}
	if f.ChatEnabled != nil {
		row.ChatEnabled = *f.ChatEnabled
	}
	if f.MessageNotifyEmail != nil {
		row.MessageNotifyEmail = *f.MessageNotifyEmail
	}
	row.MessageRecipientEmail = trimLen(f.MessageRecipientEmail, 128)
	if row.MessageRecipientEmail != "" {
		if _, err := mail.ParseAddress(row.MessageRecipientEmail); err != nil || !emailReg.MatchString(row.MessageRecipientEmail) {
			return nil, response.BadRequest("website.message_recipient_invalid")
		}
	}
	if f.ContactConsent != nil {
		row.ContactConsent = *f.ContactConsent
	}
	row.ContactConsentURL = trimLen(f.ContactConsentURL, 255)
	// 开关开着就必须有可点的政策地址：勾选项没有正文可读，等于让人盲签，合规上站不住。
	if row.ContactConsent && !footerURLValid(row.ContactConsentURL, false) {
		return nil, response.BadRequest("website.contact_consent_url_invalid")
	}
	// 供应商实力档案：成立年份钳到合理区间（0 = 不展示），其余按展示长度截断。
	if f.EstablishedYear != nil {
		y := *f.EstablishedYear
		if y < 0 || y > time.Now().Year() {
			return nil, response.BadRequest("website.established_year_invalid")
		}
		row.EstablishedYear = y
	}
	row.StaffCount = trimLen(f.StaffCount, 32)
	row.AnnualRevenue = trimLen(f.AnnualRevenue, 64)
	row.MainMarkets = trimLen(f.MainMarkets, 200)
	row.ResponseTime = trimLen(f.ResponseTime, 32)
	if f.PurchaseEnabled != nil {
		row.PurchaseEnabled = *f.PurchaseEnabled
	}
	offices, err := normalizeOffices(f.Offices)
	if err != nil {
		return nil, err
	}
	if raw, merr := json.Marshal(offices); merr != nil {
		return nil, merr
	} else {
		row.OfficesJSON = string(raw)
	}
	if err := s.db.WithContext(ctx).Save(row).Error; err != nil {
		return nil, err
	}
	// 官网默认语言与前缀表现已支持运行期热切换（无前缀路由动态读 SiteDefaultLanguage，
	// 带前缀走动态分发），保存设置后立即生效，不再需要重启。
	SetSiteDefault(row.DefaultLang)
	return row, nil
}

// ---- 导航 ----

func (s *Service) ListNavs(ctx context.Context) ([]Nav, error) {
	var rows []Nav
	err := s.db.WithContext(ctx).Order("sort, id").Find(&rows).Error
	return rows, err
}

// navHrefValid 判断导航链接是否落在官网能服务的地址上：站内锚点、绝对外部链接，
// 或官网注册的页面路由（可带语言前缀、查询串与锚点）。
// 裸路径（"xx"）与后台客户端路由（/users 等）都不合法——后者会让访客落进后台 SPA 外壳。
func navHrefValid(href string) bool {
	href = strings.TrimSpace(href)
	if href == "" {
		return false
	}
	if strings.HasPrefix(href, "#") {
		return true
	}
	lower := strings.ToLower(href)
	for _, scheme := range []string{"http://", "https://", "mailto:", "tel:"} {
		if strings.HasPrefix(lower, scheme) {
			return true
		}
	}
	if !strings.HasPrefix(href, "/") {
		return false
	}
	p := href
	if i := strings.IndexAny(p, "?#"); i >= 0 {
		p = p[:i]
	}
	p = stripLangPrefix(p)
	if p == "" || p == "/" {
		return true
	}
	for _, prefix := range []string{"/news", "/products", "/plugins", "/docs", "/contact"} {
		if p == prefix || strings.HasPrefix(p, prefix+"/") {
			return true
		}
	}
	return strings.HasPrefix(p, "/p/") && len(p) > len("/p/")
}

func navHrefPath(href string) string {
	href = strings.TrimSpace(href)
	if i := strings.IndexAny(href, "?#"); i >= 0 {
		href = href[:i]
	}
	return stripLangPrefix(href)
}

// navPageSlug 取出站内页面链接里的 slug（/p/about、/en/p/about?x=1 都可）。
func navPageSlug(href string) (string, bool) {
	slug, ok := strings.CutPrefix(navHrefPath(href), "/p/")
	if !ok || slug == "" {
		return "", false
	}
	return slug, true
}

func (s *Service) SaveNav(ctx context.Context, id idgen.ID, f ItemForm) (*Nav, error) {
	f.Label = trimLen(f.Label, 64)
	f.Description = trimLen(f.Description, 200)
	f.Href = trimLen(f.Href, 255)
	if f.Label == "" || f.Href == "" {
		return nil, response.BadRequest("website.nav_required")
	}
	if !navHrefValid(f.Href) {
		return nil, response.BadRequest("website.nav_href_invalid", f.Href)
	}
	if slug, ok := navPageSlug(f.Href); ok {
		var n int64
		if err := s.db.WithContext(ctx).Model(&Page{}).Where("slug = ?", slug).Count(&n).Error; err != nil {
			return nil, err
		}
		if n == 0 {
			return nil, response.BadRequest("website.nav_page_missing", slug)
		}
	}
	var row Nav
	if id != 0 {
		if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
			return nil, err
		}
	} else {
		row = Nav{}
	}
	var all []Nav
	if err := s.db.WithContext(ctx).Select("id", "parent_id", "position").Find(&all).Error; err != nil {
		return nil, err
	}
	// 官网导航是平台级数据（无 tenant_id），父级存在性校验即等价于「同一租户」。
	parents := navParentMap(all)
	// 子项的槽位跟随父级：页脚列里的链接不允许挂着页头的 position，否则同一棵树
	// 会被拆到两个槽位里（页脚只画一层子项，多出来的子项会整段消失）。
	posByID := make(map[uint64]string, len(all))
	for _, n := range all {
		posByID[uint64(n.ID)] = navPositionOf(n.Position)
	}
	position := navPositionOf(f.Position)
	if pid := uint64(f.ParentID); pid != 0 {
		if p, ok := posByID[pid]; ok {
			position = p
		}
	}
	level, err := navDepth(parents, uint64(row.ID), uint64(f.ParentID))
	if err != nil {
		return nil, err
	}
	// 挂到新父级后整棵子树会整体下移，深度上限要按子树层数一起判断。
	if id != 0 && level+navSubtreeHeight(parents, uint64(id))-1 > navMaxDepth {
		return nil, navBadRequest("website.nav_depth_exceeded", navMaxDepth)
	}
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, navI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.ParentID, row.Label, row.Href = f.ParentID, f.Label, f.Href
	row.Description = f.Description
	row.Sort, row.Enabled, row.I18nJSON = f.Sort, f.Enabled, i18n
	row.Position = position
	if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
		return nil, err
	}
	// 顶级项换槽位（页头↔页脚）时后代跟着走，一棵树只属于一个槽位。
	// 只在更新时可能出现：新建的行还没有子项。
	if id != 0 {
		if ids := navSubtreeIDs(parents, uint64(row.ID)); len(ids) > 1 {
			list := make([]int64, 0, len(ids)-1)
			for _, v := range ids {
				if v != uint64(row.ID) {
					list = append(list, int64(v))
				}
			}
			if len(list) > 0 {
				if err := s.db.WithContext(ctx).Model(&Nav{}).
					Where("id IN ? AND position <> ?", list, position).
					Update("position", position).Error; err != nil {
					return nil, err
				}
			}
		}
	}
	return &row, nil
}

// DeleteNav 级联删除自身与全部后代，避免留下孤儿节点。
func (s *Service) DeleteNav(ctx context.Context, id idgen.ID) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var rows []Nav
		if err := tx.Select("id", "parent_id").Find(&rows).Error; err != nil {
			return err
		}
		ids := navSubtreeIDs(navParentMap(rows), uint64(id))
		if len(ids) == 0 {
			return nil
		}
		list := make([]int64, len(ids))
		for i, v := range ids {
			list[i] = int64(v)
		}
		return tx.Delete(&Nav{}, "id IN ?", list).Error
	})
}

// DeleteNavs 批量删除导航：每一项连同其全部后代一起删（与单条删除同口径），返回实际删除条数。
func (s *Service) DeleteNavs(ctx context.Context, ids []idgen.ID) (int64, error) {
	var n int64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var rows []Nav
		if err := tx.Select("id", "parent_id").Find(&rows).Error; err != nil {
			return err
		}
		parents := navParentMap(rows)
		set := make(map[uint64]bool, len(ids))
		for _, id := range ids {
			for _, v := range navSubtreeIDs(parents, uint64(id)) {
				set[v] = true
			}
		}
		if len(set) == 0 {
			return response.NotFound("website.nav_not_found")
		}
		list := make([]int64, 0, len(set))
		for v := range set {
			list = append(list, int64(v))
		}
		res := tx.Delete(&Nav{}, "id IN ?", list)
		if res.Error != nil {
			return res.Error
		}
		n = res.RowsAffected
		return nil
	})
	return n, err
}

// ReorderNavs 在一个事务内批量写入 parentId / sort（拖拽排序与改上级共用）。
// sort 为 0 时按 items 顺序补 10、20…，兼容只传 id 的调用方。
func (s *Service) ReorderNavs(ctx context.Context, items []NavOrderItem) error {
	if len(items) == 0 {
		return nil
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var rows []Nav
		if err := tx.Select("id", "parent_id", "updated_at").Find(&rows).Error; err != nil {
			return err
		}
		if err := navOrderConflict(rows, items); err != nil {
			return err
		}
		// 孤儿行（父级已被并发删除/历史脏数据）会卡死整树校验：任何一次拖拽都报
		// nav_parent_missing。先把它们静默洗回顶级，再继续——这与前端 buildNavTree
		// 对孤儿按顶级兜底是同一口径，管理员在列表里也能看见并手动归位。
		known := make(map[uint64]bool, len(rows))
		for _, r := range rows {
			known[uint64(r.ID)] = true
		}
		for _, r := range rows {
			pid := uint64(r.ParentID)
			if pid == 0 || known[pid] {
				continue
			}
			if err := tx.Model(&Nav{}).Where("id = ?", int64(r.ID)).Update("parent_id", 0).Error; err != nil {
				return err
			}
			r.ParentID = 0
		}
		parents := navParentMap(rows)
		for i := range items {
			if _, ok := parents[uint64(items[i].ID)]; !ok {
				return navBadRequest("website.nav_not_found")
			}
			if items[i].Sort == 0 {
				items[i].Sort = (i + 1) * 10
			}
			parents[uint64(items[i].ID)] = uint64(items[i].ParentID)
		}
		if err := validateNavParents(parents); err != nil {
			return err
		}
		for _, it := range items {
			if err := tx.Model(&Nav{}).Where("id = ?", int64(it.ID)).
				Updates(map[string]any{"parent_id": it.ParentID, "sort": it.Sort}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// ---- 特性卡片 ----

func (s *Service) ListFeatures(ctx context.Context) ([]Feature, error) {
	var rows []Feature
	err := s.db.WithContext(ctx).Order("sort, id").Find(&rows).Error
	return rows, err
}

func (s *Service) SaveFeature(ctx context.Context, id idgen.ID, f FeatureForm) (*Feature, error) {
	f.Title = trimLen(f.Title, 128)
	f.Description = trimLen(f.Description, 500)
	f.Icon = trimLen(f.Icon, 64)
	if _, ok := iconPaths[f.Icon]; !ok {
		// 图标名只收模板内置集合；未知名（含历史残留）退回空串，官网渲染有 defaultIcon 兜底。
		f.Icon = ""
	}
	if f.Title == "" {
		return nil, response.BadRequest("website.feature_title_required")
	}
	var row Feature
	if id != 0 {
		if err := s.db.WithContext(ctx).First(&row, "id = ?", int64(id)).Error; err != nil {
			return nil, err
		}
	} else {
		row = Feature{}
	}
	i18n, err := pi18n.Normalize(f.I18nJSON, siteLocales{}, featureI18nFields)
	if err != nil {
		return nil, response.BadRequest("website.i18n_invalid").Wrap(err)
	}
	row.Icon, row.Title, row.Description, row.Sort, row.Enabled, row.I18nJSON = f.Icon, f.Title, f.Description, f.Sort, f.Enabled, i18n
	if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func (s *Service) DeleteFeature(ctx context.Context, id idgen.ID) error {
	return s.db.WithContext(ctx).Delete(&Feature{}, "id = ?", int64(id)).Error
}

// DeleteFeatures 批量删除特性卡片，返回实际删除条数（语义同 DeletePages）。
func (s *Service) DeleteFeatures(ctx context.Context, ids []idgen.ID) (int64, error) {
	res := s.db.WithContext(ctx).Delete(&Feature{}, "id IN ?", int64IDs(ids))
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, response.NotFound("website.feature_not_found")
	}
	return res.RowsAffected, nil
}
