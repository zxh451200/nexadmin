package website

import (
	"context"
	"crypto/ed25519"
	"encoding/xml"
	"errors"
	"fmt"
	"html/template"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"nexadmin/core/ai"
	"nexadmin/core/plugin/market"
	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
	"nexadmin/plugins/maps"
)

// 公开官网页（匿名 SSR）。路由注册在根引擎的 RootGroup 上（见 plugin.go），
// 已带插件授权闸门与本插件自己的 IP 限流。

type siteHandler struct {
	svc *Service
	log *zap.Logger
	pkg *packageCache
	// catalog 允许测试注入市场目录；nil 时读 config/plugin-market.yaml。
	catalog func() []market.Entry
	// marketOn 允许测试注入市场开关；nil 时读站点设置。
	marketOn func() (bool, error)
	// signKey 为空表示不签名（未配置 NEXADMIN_MARKET_SIGN_KEY）。
	signKey ed25519.PrivateKey
	// previewKey 是草稿预览令牌的签名密钥（复用框架 JWT 密钥）；nil = 预览关闭。
	previewKey []byte
	// contactGate 是在线留言的 IP 投稿计数（共享 cache 优先，多实例一致；未装配回退进程内）。
	contactGate *ipGate
	// uploadGate 是询盘附件的 IP 计数（每 IP 每分钟 20 次）：上传比投稿重，
	// 但一条询盘可能带几个文件，不能沿用留言的 5 次窗口。
	uploadGate *ipGate
	// orderGate 是在线购买的 IP 计数（每 IP 每分钟 10 次）：匿名资金入口，
	// 比留言重得多——一次购买要建支付单并拉起渠道，滥用即刷单。
	orderGate *ipGate
	// gw 是 AI 网关（未配置时为 nil）：访客聊天翻译与管理端内容机翻共用同一个实例。
	gw *ai.Gateway
	// langEngine 是运行期多语言前缀页面的隔离子引擎：路由树固定，按当前内存语言表动态匹配，
	// 让后台改语言清单/前缀/官网默认语言无需重启根引擎。
	langEngine *gin.Engine
	// pluginActive 由插件管理器注入：插件被停用后动态分发立即让路，不继续出公开页。
	pluginActive func() bool
}

// contactAllowed 报告这个 IP 还能不能投稿；超限已经写好 Retry-After。
func (h *siteHandler) contactAllowed(c *gin.Context) bool {
	ok, retry := h.contactGate.check(c.Request.Context(), c.ClientIP())
	if ok {
		return true
	}
	secs := int(retry.Seconds())
	if secs < 1 {
		secs = 1
	}
	c.Header("Retry-After", strconv.Itoa(secs))
	return false
}

// baseView 装配站点级数据（设置、导航、特性、最新新闻）与页脚年份。
func (h *siteHandler) baseView(ctx context.Context, lang string, postLimit int) (*siteView, error) {
	data, err := h.svc.SiteData(ctx, postLimit, lang)
	if err != nil {
		return nil, err
	}
	set := data.Setting
	// 币种换算器：汇率表在站点设置里维护（USD 基准），展示币种先取站点默认，
	// render 阶段按访客 cookie（nex-site-currency）升级。表为空时 fx 不启用，
	// 模板 FxCur/FxMoney 原样返回，价格行为与旧版一致。
	rates, _ := parseCurrencyRates(set.CurrencyRatesJSON)
	// FAQ 按语言取译文：非默认语言只展示有译文的条目，没翻译就不摆中文问答。
	langCode := languageOr(lang).Code
	faqs := h.svc.PublicFaqs(ctx, langCode)
	v := &siteView{
		fx:       &fx{rates: rates, display: set.DefaultCurrency},
		SiteName: set.SiteName, SiteDesc: set.SiteDesc, LogoURL: set.LogoURL,
		SiteOrigin: set.SiteOrigin, FaviconURL: set.FaviconURL, OgImageURL: set.OgImageURL,
		HeadCode:    template.HTML(set.HeadCode),
		TitleSuffix: set.TitleSuffix, HomeSlug: set.HomeSlug,
		HeroImageURL: set.HeroImageURL, HeroImageDarkURL: set.HeroImageDarkURL,
		ChatEnabled: set.ChatEnabled,
		ThemeID:     set.Theme,
		HomeTitle:   set.HomeTitle, HomeSubtitle: set.HomeSubtitle,
		HomeCTALabel: set.HomeCTALabel, HomeCTAHref: set.HomeCTAHref,
		ContactEmail: set.ContactEmail, ContactPhone: set.ContactPhone,
		EstablishedYear: set.EstablishedYear, StaffCount: set.StaffCount,
		AnnualRevenue: set.AnnualRevenue, MainMarkets: set.MainMarkets,
		ResponseTime: set.ResponseTime,
		QRCodeURL:    set.QRCodeURL, QRCodeCaption: set.QRCodeCaption,
		Socials: parseSocials(set.SocialsJSON), FriendLinks: parseFriendLinks(set.FriendLinksJSON),
		ICP: set.ICP, FooterNote: set.FooterNote,
		SeoKeywords: set.SeoKeywords, MarketEnabled: set.MarketEnabled,
		PurchaseEnabled: set.PurchaseEnabled,
		Offices:         parseOffices(set.OfficesJSON),
		Faqs:            faqs,
		Consent:         set.ContactConsent, ConsentURL: set.ContactConsentURL,
		Navs: data.Navs, FooterNavs: data.FooterNavs, Features: data.Features, Posts: data.Posts,
		Year: time.Now().Year(),
		Lang: languageOr(lang), Languages: Languages(),
		// 文档随二进制内嵌，始终可用；顶层导航与移动菜单都展示入口。
		DocsEnabled: true,
	}
	if v.SiteName == "" {
		v.SiteName = "NexAdmin"
	}
	return v, nil
}

// composeTitle 组合 <title> 的「标题」段：`{标题} - {后缀}`。后缀取站点设置的
// title_suffix，空回退站点名——「关于我们 - NexAdmin」与「关于我们 - 某品牌」只差一个配置。
func (v *siteView) composeTitle(pageTitle string) string {
	suffix := strings.TrimSpace(v.TitleSuffix)
	if suffix == "" {
		suffix = v.SiteName
	}
	return pageTitle + " - " + suffix
}

func (h *siteHandler) render(c *gin.Context, name string, status int, v *siteView) {
	// 模板集按站点设置的主题选；主题被卸载/设置残留时 themePackFor 回退 default，
	// 站点永远可访问（宁可样式退回内置，也不给访客看 500）。
	t, ok := themePackFor(v.ThemeID)[name]
	if !ok {
		_ = c.Error(fmt.Errorf("website: template %q missing (theme %s)", name, v.ThemeID))
		c.String(http.StatusInternalServerError, "template %q missing", name)
		return
	}
	v.ensureLang()
	// 展示币种按访客 cookie 升级：默认币种非空且 cookie 值在汇率表内才认，
	// 之后才能决定头部弹层显不显示（CurrencyOn）。所有公开页都过 render，
	// 弹层数据与价格换算在这里统一定型。
	if v.fx.display != "" && len(v.fx.rates) > 0 {
		if cur, cerr := c.Cookie(currencyCookie); cerr == nil {
			if _, ok := v.fx.rates[strings.ToUpper(cur)]; ok {
				v.fx.display = strings.ToUpper(cur)
			}
		}
	}
	if v.fx.enabled() {
		v.CurrencyOn = true
		v.DisplayCurrency = v.fx.display
		v.CurrencyOptions = currencyOptions(v.fx.rates, v.Lang.Code)
	}
	// canonical / og:url 需要绝对且带语言前缀的地址；Route 保留无前缀路径用于导航。
	v.BaseURL = siteBase(c, v.SiteOrigin)
	v.Route = stripLangPrefix(c.Request.URL.Path)
	v.Path = v.Lang.Path(v.Route)
	v.Query = c.Request.URL.RawQuery
	// JSON-LD 统一在这里装配：BaseURL 刚就位（handler 阶段还没有），canonical/图片补全才不是相对路径。
	v.OrgLD = orgJSONLD(v)
	switch {
	case v.Product != nil:
		v.PageLD = productJSONLD(v, v.Product)
	case v.Post != nil:
		v.PageLD = articleJSONLD(v, v.Post)
	// FAQ 独立页整页都是可见问答，才有资格挂 FAQPage；首页板块虽然渲染同一份清单，
	// 同一批问答不做双页声明——富摘要以 /faq 为唯一来源，避免两个 URL 抢同一个富结果。
	case len(v.Faqs) > 0 && v.Route == "/faq":
		v.PageLD = faqJSONLD(v.Faqs)
	}
	// 站点默认分享图兜底：内容级 OGImage 为空时用站点设置（absURL 补协议），仍空由模板回退内置 og.png。
	if v.OGImage == "" && v.OgImageURL != "" {
		v.OGImage = v.OgImageURL
	}
	// handler 阶段 v.BaseURL 尚未就位（在上方 131 行才赋值），内容级 OGImage 此时可能还是相对路径。
	// 统一在这里做绝对化：og:image / twitter:image 与 ImageObject JSON-LD 都要求绝对 URL，
	// 相对路径在微信 / Facebook / LinkedIn 的分享卡片上会被忽略。
	if v.OGImage != "" {
		v.OGImage = absURL(v.BaseURL, v.OGImage)
	}
	var b strings.Builder
	if err := t.ExecuteTemplate(&b, "layout", v); err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "render failed")
		return
	}
	c.Data(status, "text/html; charset=utf-8", []byte(b.String()))
}

func (h *siteHandler) notFound(c *gin.Context, v *siteView) {
	if v == nil {
		var err error
		if v, err = h.baseView(c.Request.Context(), langOf(c).Code, 3); err != nil {
			_ = c.Error(err)
			c.String(http.StatusInternalServerError, "render failed")
			return
		}
	}
	v.Title = v.composeTitle(v.T("notfound.title"))
	h.render(c, "notfound", http.StatusNotFound, v)
}

// GET / —— 官网首页。站点设置把某张单页设为首页时渲染该页内容（替换内置 Hero 页），
// 与 /p/:slug 同一套发布判定；页面被删或（在当前语言）下线时静默回退内置首页——
// 首页永远可访问，比 404 稳，也省得管理员每次改版还要回头动首页设置。
func (h *siteHandler) home(c *gin.Context) {
	lang := langOf(c)
	v, err := h.baseView(c.Request.Context(), lang.Code, 3)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	if slug := strings.TrimSpace(v.HomeSlug); slug != "" {
		if p, perr := h.svc.PublishedPageBy(c.Request.Context(), slug, lang.Code); perr == nil {
			v.Page = p
			v.Title = v.composeTitle(p.Title)
			if p.SeoTitle != "" {
				v.SeoTitle = v.composeTitle(p.SeoTitle)
			}
			if p.SeoDesc != "" {
				v.Desc = p.SeoDesc
			} else {
				v.Desc = v.SiteDesc
			}
			v.OGImage = absURL(v.BaseURL, p.OgImage)
			v.Noindex = p.Noindex
			// 语言切换器保持站点全局清单：切到该页未发布的语言时回退内置首页，而不是没有入口。
			h.render(c, "page", http.StatusOK, v)
			return
		}
	}
	// 标题用首页主标题（两行合成一行），比整段站点描述更适合 <title> 与搜索结果。
	v.Title = homePageTitle(v.SiteName, v.HomeTitle, v.SiteDesc)
	v.Desc = v.SiteDesc
	// 品牌主题的首页消费产品/类目/更多新闻（精选导轨、案例区与新闻区各取所需）；
	// default 首页不用这些字段，所以只在选了主题时多查，不给未换肤的站点加成本。
	if v.ThemeID != "" {
		if products, _, perr := h.svc.PublishedProductsPage(c.Request.Context(), lang.Code, termFilter{}, "", 1, 8); perr == nil {
			v.Products = products
		}
		if cats, cerr := h.svc.ListProductCategories(c.Request.Context()); cerr == nil {
			for i := range cats {
				cats[i].localize(lang.Code)
			}
			v.ProductCategories = ProductCategoryLinks(cats, "")
		}
		// 首页新闻区只展示 3 条（模板自己截），案例区还要从最新新闻里按栏目筛案例，
		// 所以主题首页把窗口放宽到 6 条。
		if posts, _, perr := h.svc.PublishedPostsPage(c.Request.Context(), lang.Code, termFilter{}, "", 1, 6); perr == nil {
			v.Posts = posts
		}
	}
	if v.MarketEnabled {
		v.FeaturedPlugins = marketCards(featuredEntries(h.marketEntries(), 3), h.marketStats(c.Request.Context()), lang.Code)
	}
	if l, ok := suggestLanguage(c); ok {
		v.Suggest, v.SuggestLang = true, l
		c.Header("Vary", "Accept-Language")
	}
	h.render(c, "home", http.StatusOK, v)
}

// homePageTitle 生成首页 <title>：优先主标题，其次站点描述，最后只有站名。
func homePageTitle(siteName, homeTitle, siteDesc string) string {
	if t := strings.Join(strings.Split(strings.TrimSpace(homeTitle), "\n"), " "); t != "" {
		return siteName + " — " + t
	}
	if siteDesc != "" {
		return siteName + " — " + siteDesc
	}
	return siteName
}

// newsPageSize 是公开新闻列表每页条数。
const newsPageSize = 20

// GET /news —— 新闻列表：?category=栏目 / ?tag=标签 收窄，?q=关键词 检索，?page=N 翻页。
// 归档与全部共用这一条路由：查询式归档不占 /news/:slug 的下一段，
// 不会和文章的 slug 抢路由（Gin 在同一层同时挂静态段和通配段会直接 panic）。
func (h *siteHandler) newsList(c *gin.Context) {
	ctx := c.Request.Context()
	lang := langOf(c)
	v, err := h.baseView(ctx, lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	page, _ := strconv.Atoi(c.Query("page"))
	// 检索词限长，避免超长 query 打到 LIKE 和标题上；超长直接截断而不是报错（口径同产品列表）。
	q := strings.TrimSpace(c.Query("q"))
	if r := []rune(q); len(r) > 80 {
		q = string(r[:80])
	}
	vals := url.Values{}
	if q != "" {
		vals.Set("q", q)
	}
	term := termFilter{}
	// 栏目/标签不存在就是 404，而不是「这个筛选下暂时没内容」：前者是链接写错了，
	// 后者是编辑部还没发，两者给访客的信息完全不同。
	if slug := strings.TrimSpace(c.Query("category")); slug != "" {
		row, cerr := h.svc.CategoryBySlug(ctx, slug)
		if cerr != nil {
			h.notFound(c, nil)
			return
		}
		row.localize(lang.Code)
		term = termFilter{Kind: "category", Slug: row.Slug}
		v.NewsKind, v.NewsTermName = "category", row.Title
		vals.Set("category", row.Slug)
		v.Title = v.composeTitle(v.TF("news.categoryTitleTag", row.Title))
	} else if slug := strings.TrimSpace(c.Query("tag")); slug != "" {
		row, terr := h.svc.TagBySlug(ctx, slug)
		if terr != nil {
			h.notFound(c, nil)
			return
		}
		term = termFilter{Kind: "tag", Slug: row.Slug}
		v.NewsKind, v.NewsTermName = "tag", row.Name
		vals.Set("tag", row.Slug)
		v.Title = v.composeTitle(v.TF("news.tagTitleTag", row.Name))
	}
	// 筛选串（栏目/标签 + 检索词）一起进 canonical 与翻页链接，语义同产品列表的 ProductTermQuery。
	v.NewsTermQuery = vals.Encode()
	v.NewsQuery = q
	posts, total, err := h.svc.PublishedPostsPage(ctx, lang.Code, term, q, page, newsPageSize)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	cats, err := h.svc.ListCategories(ctx)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	for i := range cats {
		cats[i].localize(lang.Code)
	}
	active := ""
	if term.Kind == "category" {
		active = term.Slug
	}
	v.NewsCategories = CategoryLinks(cats, active)
	// 侧栏标签云：ListPublicTags 只下发有新闻在用的标签（按用量排序限流）；取数失败静默缺席。
	if tags, terr := h.svc.ListPublicTags(ctx); terr == nil {
		tagActive := ""
		if term.Kind == "tag" {
			tagActive = term.Slug
		}
		v.NewsTags = TagLinks(tags, tagActive)
	}
	v.Posts = posts
	v.NewsPage, v.NewsTotalPages = pageOf(page), pagesOf(total, newsPageSize)
	// 第 1 页才是规范地址：?page=2 不进 canonical，避免搜索引擎把每页当独立页面收录；
	// 搜索结果页也不收录，否则任意关键词都能生成一条可索引的站内 URL（与产品列表同口径）。
	v.Noindex = v.NewsPage > 1 || q != ""
	if q != "" {
		v.Title = v.composeTitle(v.TF("news.searchTitleTag", q))
	} else if v.NewsTermName == "" {
		v.Title = v.composeTitle(v.T("news.pageTitleTag"))
	}
	v.Desc = v.TF("news.pageDesc", v.SiteName)
	h.render(c, "news", http.StatusOK, v)
}

func pageOf(p int) int {
	if p < 1 {
		return 1
	}
	return p
}

func pagesOf(total int64, size int) int {
	if total <= 0 {
		return 1
	}
	n := int((total + int64(size) - 1) / int64(size))
	if n < 1 {
		return 1
	}
	return n
}

// GET /news/:slug —— 新闻详情。
func (h *siteHandler) postDetail(c *gin.Context) {
	lang := langOf(c)
	slug := c.Param("slug")
	p, err := h.svc.PublishedPostBy(c.Request.Context(), slug, lang.Code)
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			_ = c.Error(err)
			c.String(http.StatusInternalServerError, "site unavailable")
			return
		}
		// 未发布（不存在、整篇草稿或定时未到点）都按 404 走；唯一例外是
		// 管理端签发的预览链接：令牌有效就照常渲染，发布前能看到真实版式。
		draft, derr := h.svc.PostBySlug(c.Request.Context(), slug, lang.Code)
		if derr != nil || !verifyPostPreview(h.previewKey, slug, c.Query("preview"), time.Now()) {
			h.notFound(c, nil)
			return
		}
		p = draft
	}
	v, err := h.baseView(c.Request.Context(), lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	v.Title = v.composeTitle(p.Title)
	// SEO 标题是完整标题的覆盖：填了就替换「文章标题」，站点名后缀保持一致的组合规律。
	if p.SeoTitle != "" {
		v.SeoTitle = v.composeTitle(p.SeoTitle)
	}
	switch {
	case p.SeoDesc != "":
		v.Desc = p.SeoDesc
	case p.Summary != "":
		v.Desc = p.Summary
	default:
		v.Desc = v.SiteDesc
	}
	// 新闻级关键词优先：留空才回退站点设置，与 meta description 的取舍一致。
	if p.SeoKeywords != "" {
		v.SeoKeywords = p.SeoKeywords
	}
	v.Post = p
	// 上一篇 / 下一篇：按列表顺序取该语言已发布的相邻两篇；加载失败不挡详情，导航静默缺席。
	if prev, next, nerr := h.svc.PublishedPostNeighbors(c.Request.Context(), lang.Code, slug); nerr == nil {
		v.PostPrev, v.PostNext = prev, next
	} else if h.log != nil {
		h.log.Warn("website: 新闻相邻导航加载失败", zap.Error(nerr), zap.String("slug", slug))
	}
	// og:image 只认绝对 URL；文章设了封面就用封面，否则模板回退站点默认图。
	v.OGImage = absURL(v.BaseURL, p.CoverURL)
	// 详情页的蜘蛛口径：og:type=article + 发布时间（Article/面包屑 JSON-LD 在 render() 装配）。
	v.OGType = "article"
	if p.PublishedAt != nil {
		v.OGPublishedAt = p.PublishedAt.Format(time.RFC3339)
	}
	v.Noindex = p.Noindex
	// hreflang、og:locale:alternate 与语言切换器都遍历 v.Languages：未发布的语言不能出现在这里。
	v.Languages = visibleLanguages(p.Published, p.PublishedJSON)
	h.render(c, "post", http.StatusOK, v)
}

// absURL 把站内相对路径补成绝对地址：og:image / twitter:image 只认绝对 URL，
// 相对路径在多数平台上会被忽略。已是 http(s) 或协议相对的地址原样返回。
func absURL(base, u string) string {
	if u == "" {
		return ""
	}
	if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "//") {
		return u
	}
	if !strings.HasPrefix(u, "/") {
		u = "/" + u
	}
	return strings.TrimSuffix(base, "/") + u
}

// GET /products —— 产品列表：?category=类目 收窄，?q=关键词 检索，?page=N 翻页。
// 与新闻列表同构：查询式归档不占 /products/:slug 的下一段，不会和商品 slug 抢路由。
func (h *siteHandler) productsList(c *gin.Context) {
	ctx := c.Request.Context()
	lang := langOf(c)
	v, err := h.baseView(ctx, lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	page, _ := strconv.Atoi(c.Query("page"))
	// 检索词限长，避免超长 query 打到 LIKE 和标题上；超长直接截断而不是报错。
	q := strings.TrimSpace(c.Query("q"))
	if r := []rune(q); len(r) > 80 {
		q = string(r[:80])
	}
	term := termFilter{}
	vals := url.Values{}
	// 类目不存在就是 404，而不是「这个筛选下暂时没内容」：前者是链接写错了，
	// 后者是还没上商品，两者给访客的信息完全不同。
	if slug := strings.TrimSpace(c.Query("category")); slug != "" {
		row, cerr := h.svc.ProductCategoryBySlug(ctx, slug)
		if cerr != nil {
			h.notFound(c, nil)
			return
		}
		row.localize(lang.Code)
		term = termFilter{Kind: "category", Slug: row.Slug}
		v.ProductTermName = row.Title
		v.ProductTermSlug = row.Slug
		vals.Set("category", row.Slug)
		v.Title = v.composeTitle(v.TF("products.categoryTitleTag", row.Title))
	}
	if q != "" {
		vals.Set("q", q)
	}
	// 排序白名单：非法值一律回落到「最新」，避免把用户输入拼进 ORDER BY。
	sort := c.Query("sort")
	switch sort {
	case "price_asc", "price_desc":
		vals.Set("sort", sort)
	default:
		sort = "latest"
	}
	term.Sort = sort
	v.ProductSort = sort
	// 筛选串同时喂给 canonical 与翻页链接：分类 + 关键词 + 排序 + 分页不会互相丢。
	v.ProductTermQuery = vals.Encode()
	v.ProductQuery = q
	// 类目树先取：选中父类时要拿到它的后代 slug，才能把子类商品一起查出来。
	cats, err := h.svc.ListProductCategories(ctx)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	for i := range cats {
		cats[i].localize(lang.Code)
	}
	active := ""
	if term.Kind == "category" {
		active = term.Slug
		term.Slugs = descendantSlugs(cats, active)
	}
	v.ProductCategories = ProductCategoryLinks(cats, active)
	products, total, err := h.svc.PublishedProductsPage(ctx, lang.Code, term, q, page, productsPageSize)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	// 左栏「精选橱窗」：始终取最新上架的几条，不跟当前筛选走，加载失败静默缺席。
	if featured, _, ferr := h.svc.PublishedProductsPage(ctx, lang.Code, termFilter{}, "", 1, 5); ferr == nil {
		v.ProductsFeatured = featured
	}
	// 分类链接在后端拼完整 URL：html/template 对「文本 + 动作」拼出的 href 会二次转义
	// 查询串里的 = / &，模板里只放一个动作最稳。
	v.ProductAllURL = v.URL("/products")
	linkVals := url.Values{}
	if q != "" {
		linkVals.Set("q", q)
	}
	if sort != "latest" {
		linkVals.Set("sort", sort)
	}
	if enc := linkVals.Encode(); enc != "" {
		v.ProductAllURL += "?" + enc
	}
	for i := range v.ProductCategories {
		u := v.URL("/products") + "?category=" + url.QueryEscape(v.ProductCategories[i].Slug)
		if q != "" {
			u += "&q=" + url.QueryEscape(q)
		}
		if sort != "latest" {
			u += "&sort=" + sort
		}
		v.ProductCategories[i].Href = u
	}
	// 折树放在 href 填完之后：Children 是结构体拷贝，链接跟着一起带过去，
	// 不用在树里再拼一遍查询串。
	v.ProductCategoryTree = NestProductCategories(v.ProductCategories)
	v.Products = products
	v.ProductsTotal = int(total)
	v.ProductsPage, v.ProductsTotalPages = pageOf(page), pagesOf(total, productsPageSize)
	// 第 1 页才是规范地址：?page=2 不进 canonical；搜索结果页也不收录，
	// 否则任意关键词都能生成一条可索引的站内 URL。
	v.Noindex = v.ProductsPage > 1 || q != ""
	if q != "" {
		v.Title = v.composeTitle(v.TF("products.searchTitleTag", q))
	} else if v.ProductTermName == "" {
		v.Title = v.composeTitle(v.T("products.pageTitleTag"))
	}
	v.Desc = v.TF("products.pageDesc", v.SiteName)
	h.render(c, "products", http.StatusOK, v)
}

// GET /products/:slug —— 产品详情（对标阿里商详：图集 / 价格 / 起订量 / 属性 / 富文本详情）。
func (h *siteHandler) productDetail(c *gin.Context) {
	lang := langOf(c)
	slug := c.Param("slug")
	p, err := h.svc.PublishedProductBy(c.Request.Context(), slug, lang.Code)
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			_ = c.Error(err)
			c.String(http.StatusInternalServerError, "site unavailable")
			return
		}
		// 未上架（不存在、草稿或该语言未发布）按 404 走；唯一例外是
		// 管理端签发的预览链接：令牌有效就照常渲染，发布前能看到真实版式。
		draft, derr := h.svc.ProductBySlug(c.Request.Context(), slug, lang.Code)
		if derr != nil || !verifyProductPreview(h.previewKey, slug, c.Query("preview"), time.Now()) {
			h.notFound(c, nil)
			return
		}
		p = draft
	}
	v, err := h.baseView(c.Request.Context(), lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	v.Title = v.composeTitle(p.Title)
	// SEO 标题是完整标题的覆盖：填了就替换「商品标题」，站点名后缀保持一致的组合规律。
	if p.SeoTitle != "" {
		v.SeoTitle = v.composeTitle(p.SeoTitle)
	}
	switch {
	case p.SeoDesc != "":
		v.Desc = p.SeoDesc
	case p.Summary != "":
		v.Desc = p.Summary
	default:
		v.Desc = v.SiteDesc
	}
	// 商品级关键词优先：留空才回退站点设置，与新闻详情的取舍一致。
	if p.SeoKeywords != "" {
		v.SeoKeywords = p.SeoKeywords
	}
	v.Product = p
	// 询盘附件的生效限制随页面下发（弹窗里直接渲染 accept 与上限，不再多一次请求）。
	lim := InquiryAttachmentLimitsFor(c.Request.Context())
	v.InquiryAccept, v.InquiryMaxBytes, v.InquiryMaxText, v.InquiryMaxFiles =
		lim.Accept, lim.MaxBytes, lim.MaxText, lim.MaxFiles
	// 上一条 / 下一条：与产品列表同序取相邻两条；加载失败不挡详情，导航静默缺席。
	if prev, next, nerr := h.svc.PublishedProductNeighbors(c.Request.Context(), lang.Code, slug); nerr == nil {
		v.ProductPrev, v.ProductNext = prev, next
	} else if h.log != nil {
		h.log.Warn("website: 产品相邻导航加载失败", zap.Error(nerr), zap.String("slug", slug))
	}
	// 同类产品推荐：同类目已上架商品（不含自身）；加载失败不挡详情，推荐区静默缺席。
	if related, rerr := h.svc.PublishedRelatedProducts(c.Request.Context(), lang.Code, p); rerr == nil {
		v.ProductsRelated = related
	} else if h.log != nil {
		h.log.Warn("website: 产品同类推荐加载失败", zap.Error(rerr), zap.String("slug", slug))
	}
	// og:image 只认绝对 URL；商品设了主图就用主图，否则模板回退站点默认图。
	// （Product/Offer + 面包屑 JSON-LD 在 render() 装配；询盘品无价时不给 offers。）
	v.OGImage = absURL(v.BaseURL, p.CoverURL)
	v.Noindex = p.Noindex
	// 无 JS 表单下单失败 303 回商品页带 order_error=<i18n key>：翻成站点文案渲染成提示条。
	v.OrderError = orderErrorText(v, c.Query("order_error"))
	// hreflang、og:locale:alternate 与语言切换器都遍历 v.Languages：未发布的语言不能出现在这里。
	v.Languages = visibleLanguages(p.Published(), p.PublishedJSON)
	h.render(c, "product", http.StatusOK, v)
}

// GET /faq —— 常见问题独立页：首页 FAQ 板块的完整版（板块多时首页放不下，深链到这里）。
// 数据复用 baseView 装配的 Faqs（PublicFaqs 按语言过滤过译文），页面本体不再查库。
func (h *siteHandler) faqPage(c *gin.Context) {
	lang := langOf(c)
	v, err := h.baseView(c.Request.Context(), lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	v.Title = v.composeTitle(v.T("faq.pageTitleTag"))
	v.Desc = v.TF("faq.pageDesc", v.SiteName)
	h.render(c, "faq", http.StatusOK, v)
}

// GET /sitemap —— 给访客看的站点地图（HTML）。爬虫用的 XML 在 /sitemap.xml，
// 两者口径一致：未发布、noindex、该语言没发的都不进，避免索引把人送进 404。
func (h *siteHandler) sitemapPage(c *gin.Context) {
	ctx := c.Request.Context()
	lang := langOf(c)
	v, err := h.baseView(ctx, lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	groups, err := h.svc.SitemapGroups(ctx, lang.Code)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	// 框架自带的插件市场与文档区只在框架展示站（未套品牌主题）摆进站点地图：
	// 品牌站导航里没有这两个入口，列出来只会让访客点进一片与业务无关的页面。
	// 分组口径与 /sitemap.xml 一致（见 sitemap），否则「给访客的索引」和
	// 「给爬虫的索引」说的就不是同一个站点。
	if v.MarketEnabled && v.ThemeID == "" {
		links := make([]SitemapLink, 0, len(h.marketEntries()))
		for _, e := range h.marketEntries() {
			links = append(links, SitemapLink{Label: localizeEntry(e, lang.Code).Name, Href: "/plugins/" + e.ID})
		}
		if g := newSitemapGroup("plugins", links, "/plugins"); len(g.Links) > 0 {
			groups = append(groups, g)
		}
	}
	if v.ThemeID == "" {
		links := make([]SitemapLink, 0, 8)
		for _, g := range docGroups {
			for _, it := range g.Items {
				links = append(links, SitemapLink{Label: resolveDoc(it, lang).Title, Href: "/docs/" + it.Slug})
			}
		}
		if g := newSitemapGroup("docs", links, "/docs"); len(g.Links) > 0 {
			groups = append(groups, g)
		}
	}
	// 常见问题独立页：有启用条目才进站点地图，空页列出来只会点进去一片空。
	if len(v.Faqs) > 0 {
		groups = append(groups, newSitemapGroup("faq", []SitemapLink{{Label: v.T("faq.title"), Href: "/faq"}}, ""))
	}
	for i := range groups {
		groups[i].Title = v.T("sitemap." + groups[i].Key)
	}
	v.SitemapGroups = groups
	v.DocsEnabled = v.ThemeID == ""
	v.Title = v.composeTitle(v.T("layout.sitemap"))
	v.Desc = v.T("sitemap.desc")
	h.render(c, "sitemap", http.StatusOK, v)
}

// GET /p/:slug —— 自定义页。
func (h *siteHandler) pageDetail(c *gin.Context) {
	lang := langOf(c)
	slug := c.Param("slug")
	p, err := h.svc.PublishedPageBy(c.Request.Context(), slug, lang.Code)
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			_ = c.Error(err)
			c.String(http.StatusInternalServerError, "site unavailable")
			return
		}
		// 未发布（不存在、整篇草稿或该语言未发布）按 404 走；唯一例外是
		// 管理端签发的预览链接：令牌有效就照常渲染，发布前能看到真实版式。
		draft, derr := h.svc.PageBySlug(c.Request.Context(), slug, lang.Code)
		if derr != nil || !verifyPagePreview(h.previewKey, slug, c.Query("preview"), time.Now()) {
			h.notFound(c, nil)
			return
		}
		p = draft
	}
	v, err := h.baseView(c.Request.Context(), lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	v.Title = v.composeTitle(p.Title)
	// SEO 标题是完整标题的覆盖：填了就替换「页面标题」，站点名后缀保持一致的组合规律。
	if p.SeoTitle != "" {
		v.SeoTitle = v.composeTitle(p.SeoTitle)
	}
	if p.SeoDesc != "" {
		v.Desc = p.SeoDesc
	} else {
		v.Desc = v.SiteDesc
	}
	v.Page = p
	// og:image 只认绝对 URL；页面设了分享图就用它，否则模板回退站点默认图。
	v.OGImage = absURL(v.BaseURL, p.OgImage)
	v.Noindex = p.Noindex
	v.Languages = visibleLanguages(p.Published, p.PublishedJSON)
	h.render(c, "page", http.StatusOK, v)
}

// 地图供应商取值沿用 maps 插件的枚举：联系页按访客语言挑厂商（zh 系→天地图，
// 其他→谷歌）。定义成 website 包内的常量别名，视图字段与模板判断都够用。
const (
	ProviderGoogle   = maps.ProviderGoogle
	ProviderTianditu = maps.ProviderTianditu
)

// GET /contact —— 联系页：联系方式 + 办公地点与地图 + 在线留言。
func (h *siteHandler) contact(c *gin.Context) {
	lang := langOf(c)
	v, err := h.baseView(c.Request.Context(), lang.Code, 0)
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "site unavailable")
		return
	}
	v.Title = v.composeTitle(v.T("contact.titleTag"))
	v.Desc = v.TF("contact.desc", v.SiteName)
	v.ContactSent = c.Query("sent") == "1"
	v.ContactError = contactErrorText(v, c.Query("error"))
	// 地图厂商按访客语言判定（zh 系→天地图优先，其他→谷歌优先）：国内外访客
	// 各自拿到可达的地图服务；对应厂商未启用则回退另一个，都没有只渲染地点卡。
	// Key 配置在「系统设置 → 地图服务」（maps 插件），tk/公钥本就是浏览器端用的。
	if len(v.Offices) > 0 {
		zh := strings.HasPrefix(strings.ToLower(lang.Code), "zh")
		prefer, fallback := ProviderGoogle, ProviderTianditu
		if zh {
			prefer, fallback = ProviderTianditu, ProviderGoogle
		}
		bc := maps.PublicBrowserConfig(c.Request.Context())
		if bc != nil {
			if p := bc[prefer]; p.Enabled && p.PublicKey != "" {
				v.MapProvider = string(prefer)
				if prefer == ProviderTianditu {
					v.TiandituTK = p.PublicKey
				}
			} else if p := bc[fallback]; p.Enabled && p.PublicKey != "" {
				v.MapProvider = string(fallback)
				if fallback == ProviderTianditu {
					v.TiandituTK = p.PublicKey
				}
			}
		}
	}
	h.render(c, "contact", http.StatusOK, v)
}

// contactErrorText 把无 JS 整页提交回跳的错误码翻成站点文案；未知码给通用失败。
func contactErrorText(v *siteView, code string) string {
	switch code {
	case "":
		return ""
	case "name":
		return v.T("contact.err.name")
	case "email":
		return v.T("contact.err.email")
	case "content":
		return v.T("contact.err.content")
	case "rate":
		return v.T("contact.err.rate")
	case "consent":
		return v.T("contact.err.consent")
	}
	return v.T("contact.err.fail")
}

// POST /contact —— 在线留言。fetch 提交回 JSON；无 JS 的整页表单提交 303 回联系页带结果。
func (h *siteHandler) contactSubmit(c *gin.Context) {
	// 先计数再解析：绑定失败也是一次投稿尝试，不能靠反复触发校验绕过配额。
	if !h.contactAllowed(c) {
		h.contactFail(c, http.StatusTooManyRequests, "rate")
		return
	}
	var f ContactForm
	if err := c.ShouldBind(&f); err != nil {
		h.contactFail(c, http.StatusBadRequest, "fail")
		return
	}
	// 蜜罐命中：静默成功，不给机器人任何反馈。
	if strings.TrimSpace(f.Company) != "" {
		h.contactOK(c)
		return
	}
	// 隐私同意：站点要求而未勾选就不入库。读设置失败同样拒绝——
	// 把「查不到」当成「没开启」，等于这道合规要求可以被数据库抖动绕过。
	set, err := h.svc.Settings(c.Request.Context())
	if err != nil {
		if h.log != nil {
			h.log.Warn("website: 留言读取站点设置失败", zap.Error(err))
		}
		h.contactFail(c, http.StatusInternalServerError, "fail")
		return
	}
	if set.ContactConsent && !f.Consent {
		h.contactFail(c, http.StatusBadRequest, "consent")
		return
	}
	if _, err := h.svc.CreateMessage(c.Request.Context(), f, c.ClientIP(), c.Request.UserAgent()); err != nil {
		var be *response.Error
		if errors.As(err, &be) {
			h.contactFail(c, be.Status, contactErrorCode(be.Key))
			return
		}
		if h.log != nil {
			h.log.Warn("website: 留言保存失败", zap.Error(err))
		}
		h.contactFail(c, http.StatusInternalServerError, "fail")
		return
	}
	h.contactOK(c)
}

func contactErrorCode(key string) string {
	switch key {
	case "website.contact_name_required":
		return "name"
	case "website.contact_email_invalid":
		return "email"
	case "website.contact_content_short":
		return "content"
	}
	return "fail"
}

func wantsJSON(c *gin.Context) bool {
	return strings.Contains(c.GetHeader("Accept"), "application/json")
}

func (h *siteHandler) contactOK(c *gin.Context) {
	if wantsJSON(c) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
		return
	}
	c.Redirect(http.StatusSeeOther, langOf(c).Path("/contact")+"?sent=1")
}

func (h *siteHandler) contactFail(c *gin.Context, status int, code string) {
	if wantsJSON(c) {
		c.JSON(status, gin.H{"ok": false, "error": code})
		return
	}
	c.Redirect(http.StatusSeeOther, langOf(c).Path("/contact")+"?error="+code)
}

var assetTypes = map[string]string{
	".css":   "text/css; charset=utf-8",
	".js":    "application/javascript; charset=utf-8",
	".json":  "application/json",
	".svg":   "image/svg+xml",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".webp":  "image/webp",
	".ico":   "image/x-icon",
	".woff2": "font/woff2",
	// feed.xsl：浏览器把 XML 套上这张表渲染成订阅说明页；MIME 不对（octet-stream）
	// Chrome 会拒绝当样式表用，feed 退回裸 XML。
	".xsl": "text/xsl; charset=utf-8",
}

// GET /website-assets/*path —— 服务 go:embed 的静态资源（site.css / site.js 等）；
// media/<id> 段落转到数据库里的上传图片（logo / 封面）。
func (h *siteHandler) asset(c *gin.Context) {
	p := strings.TrimPrefix(c.Param("path"), "/")
	if p == "" || strings.Contains(p, "..") {
		c.String(http.StatusNotFound, "not found")
		return
	}
	if rest, ok := strings.CutPrefix(p, "media/"); ok {
		h.mediaAsset(c, rest)
		return
	}
	if rest, ok := strings.CutPrefix(p, "theme/"); ok {
		h.themeAsset(c, rest)
		return
	}
	sub, err := fs.Sub(staticFS, "static")
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "asset unavailable")
		return
	}
	b, err := fs.ReadFile(sub, p)
	if err != nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	ctype := assetTypes[strings.ToLower(path.Ext(p))]
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	// 文件名带内容版本号（site.css?v=0.6.0），可安全长缓存；插件升级会换版本号。
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, ctype, b)
}

// GET /favicon.svg —— 前台站点缺省图标：圆角方块 + 站点名首字母，与页面 header/footer
// 的品牌标（.brand-mark）同一设计语言，深浅配色随浏览器主题内嵌切换。此前用一张独立的
// 渐变六边形图，和页面上的字母标对不上——标签页图标是用户看得最多的品牌位，必须与
// 页内一致。站点设置上传了 FaviconURL 时 layout 直接用上传件，这里只是缺省值；
// 后台不受影响：管理端 favicon 是平台品牌六边形核标（web/public/icon.svg），与侧栏
// BrandMark 同一枚——平台管后台、商家管前台，各自 favicon 跟随各自页面品牌。
func (h *siteHandler) favicon(c *gin.Context) {
	set, err := h.svc.Settings(c.Request.Context())
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "favicon unavailable")
		return
	}
	name := strings.TrimSpace(set.SiteName)
	if name == "" {
		name = "NexAdmin"
	}
	// 与模板 initial 同口径：取首字母大写。
	glyph := strings.ToUpper(string([]rune(name)[0]))
	svg := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="%s">
  <style>
    .tile { fill: #f7f8f8; }
    .glyph { fill: #08090a; }
    @media (prefers-color-scheme: light) {
      .tile { fill: none; }
      .glyph { fill: #08090a; }
      .ring { fill: none; stroke: rgba(8, 9, 10, 0.16); stroke-width: 2; }
    }
  </style>
  <rect class="tile" width="64" height="64" rx="20"/>
  <rect class="ring" width="63" height="63" x="0.5" y="0.5" rx="19.5"/>
  <path class="glyph" d="M16 48 V16 H25 L40 37 V16 H48 V48 H40 L24 27 V48 Z"/>
</svg>`, rssEsc.Replace(fmt.Sprintf("%s — %s", glyph, name)))
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "image/svg+xml; charset=utf-8", []byte(svg))
}

// themeAsset 服务主题插件内嵌的静态资源：rest 是 "<themeID>/<file>"。
// 缓存口径与 default 相同（文件名带内容哈希版本时可长缓存）。
func (h *siteHandler) themeAsset(c *gin.Context, rest string) {
	id, file, ok := strings.Cut(rest, "/")
	if !ok || file == "" || strings.Contains(file, "..") {
		c.String(http.StatusNotFound, "not found")
		return
	}
	t := lookupTheme(id)
	if t == nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	b, err := fs.ReadFile(t.FS, "static/"+file)
	if err != nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	ctype := assetTypes[strings.ToLower(path.Ext(file))]
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, ctype, b)
}

// mediaAsset 服务上传的图片：id 是雪花号不可变（重传生成新 id），可以 immutable。
func (h *siteHandler) mediaAsset(c *gin.Context, idStr string) {
	id, err := idgen.Parse(idStr)
	if err != nil || id <= 0 {
		c.String(http.StatusNotFound, "not found")
		return
	}
	m, err := h.svc.MediaByID(c.Request.Context(), id)
	if err != nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Data(http.StatusOK, m.Mime, m.Data)
}

// baseURL 从请求推断站点绝对地址（反代场景尊重 X-Forwarded-Proto）。
func baseURL(c *gin.Context) string {
	scheme := "http"
	if requestHTTPS(c) {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}

// siteBase 返回绝对地址前缀：站点设置里配了规范域名（SiteOrigin）就优先用它，
// 否则按请求 Host + X-Forwarded-Proto 推导（baseURL）。sitemap/robots/atom/RSS/
// JSON-LD 与页内 canonical 都走这里，保证多域名与反代场景下输出一致。
func siteBase(c *gin.Context, origin string) string {
	if o := strings.TrimSpace(origin); o != "" {
		return strings.TrimSuffix(o, "/")
	}
	return baseURL(c)
}

// notFoundPage
// notFoundPage 供核心在未注册路径上渲染官网 404（后台只占 /admin）。
func (h *siteHandler) notFoundPage(c *gin.Context) bool {
	m := c.Request.Method
	if m != http.MethodGet && m != http.MethodHead {
		return false
	}
	// 站点默认语言切换后释放出来的旧前缀：老收藏 / 旧索引链接 301 到去前缀地址，
	// 根路径已由新默认语言接管，别让旧地址直接落 404。
	if target := releasedRedirectPath(c.Request.URL.Path); target != "" {
		if q := c.Request.URL.RawQuery; q != "" {
			target += "?" + q
		}
		c.Redirect(http.StatusMovedPermanently, target)
		return true
	}
	v, err := h.baseView(c.Request.Context(), languageForPath(c.Request.URL.Path).Code, 0)
	if err != nil {
		return false
	}
	h.notFound(c, v)
	return true
}

// languageForPath 按路径前缀识别语言；未注册的 /en/... 也能渲染对应语言的 404。
// 前缀表是运行期表：站点默认语言切换后，原平台默认语言带着合成前缀也能被认出。
func languageForPath(p string) Language {
	for _, l := range Languages() {
		if l.Prefix != "" && (p == "/"+l.Prefix || strings.HasPrefix(p, "/"+l.Prefix+"/")) {
			return l
		}
	}
	return SiteDefaultLanguage()
}

// GET /robots.txt —— 官网开放收录，后台路径不允许抓取。
// Disallow 清单与公开站的实际页面口径对齐：页面（内容、列表、站点地图、联系页）
// 全部可抓；机器入口（下载、校验和、签名、附件、订单状态、签发出来的草稿预览）
// 不是给搜索引擎的页面，挡在抓取层省抓取配额。
func (h *siteHandler) robots(c *gin.Context) {
	base := baseURL(c)
	if set, serr := h.svc.Settings(c.Request.Context()); serr == nil {
		base = siteBase(c, set.SiteOrigin)
		// 运营整段覆盖：留 `{sitemap}` 占位给绝对地址，避免自定义后漏掉站点地图。
		// 空 = 继续走下面与站点实际机器入口对齐的内置规则。
		if custom := strings.TrimSpace(set.RobotsTxt); custom != "" {
			c.Header("Cache-Control", "public, max-age=3600")
			c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(strings.ReplaceAll(custom, "{sitemap}", base+"/sitemap.xml")))
			return
		}
	}
	var b strings.Builder
	b.WriteString("User-agent: *\n")
	b.WriteString("Allow: /\n")
	// 后台与框架自身入口。
	for _, p := range []string{"/admin", "/api", "/mcp", "/healthz"} {
		b.WriteString("Disallow: " + p + "\n")
	}
	// 访客订单（状态页 /orders/:no、下单与轮询端点 /website/orders*）：单人视角的
	// 机器页面，不进索引也不进 sitemap，与 SitemapEntries 口径天然一致。
	b.WriteString("Disallow: /orders/\n")
	b.WriteString("Disallow: /website/orders\n")
	// 询盘附件按签名 token 下载：不是页面。
	b.WriteString("Disallow: /website/inquiry\n")
	// 市场的机器端点：目录 JSON、签名公钥、包下载与校验和（页面 /plugins 与
	// /plugins/:id 照常可抓）。
	b.WriteString("Disallow: /plugins/index.json\n")
	b.WriteString("Disallow: /plugins/signing-key.pub\n")
	b.WriteString("Disallow: /plugins/*/download\n")
	b.WriteString("Disallow: /plugins/*/download.sha256\n")
	b.WriteString("Disallow: /plugins/*/download.sig\n")
	// 草稿预览链接挂在正常页面路径的查询串上（?preview=<token>），按查询串挡。
	b.WriteString("Disallow: /*?preview=\n")
	fmt.Fprintf(&b, "Sitemap: %s/sitemap.xml\n", base)
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(b.String()))
}

// GET /sitemap.xml —— 首页 + 新闻列表 + 已发布新闻/自定义页；每个 URL 带全语言 hreflang。
func (h *siteHandler) sitemap(c *gin.Context) {
	entries, err := h.svc.SitemapEntries(c.Request.Context())
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "sitemap unavailable")
		return
	}
	set, err := h.svc.Settings(c.Request.Context())
	if err != nil {
		_ = c.Error(err)
		c.String(http.StatusInternalServerError, "sitemap unavailable")
		return
	}
	// 插件市场与文档区只在框架展示站（未套品牌主题）收录：品牌主题站的导航与
	// /sitemap 页都不出现这两个栏目（见 sitemapPage），XML 单方面收录等于给
	// 「站点自己都不推荐」的页面烧抓取配额，也与访客视角的索引口径打架。
	if set.MarketEnabled && set.Theme == "" {
		entries = append(entries, SitemapEntry{Loc: "/plugins"})
		for _, e := range h.marketEntries() {
			entries = append(entries, SitemapEntry{Loc: "/plugins/" + e.ID})
		}
	}
	entries = append(entries, SitemapEntry{Loc: "/contact"}, SitemapEntry{Loc: "/sitemap"})
	if set.Theme == "" {
		// 文档区也进 sitemap（内容由框架 docs/*.md 渲染，随版本更新）。
		entries = append(entries, SitemapEntry{Loc: "/docs"})
		for _, g := range docGroups {
			for _, it := range g.Items {
				entries = append(entries, SitemapEntry{Loc: "/docs/" + it.Slug})
			}
		}
	}
	base := siteBase(c, set.SiteOrigin)
	langs := Languages()
	def := SiteDefaultLanguage()
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` + "\n")
	for _, e := range entries {
		b.WriteString("  <url>\n    <loc>" + xmlEscape(base+def.Path(e.Loc)) + "</loc>\n")
		// 只为该 URL 真正已发布的语言写 alternate：挂一个会 404 的地址等于自己制造索引错误。
		for _, l := range e.visibleLocales(langs) {
			b.WriteString(`    <xhtml:link rel="alternate" hreflang="` + xmlEscape(l.HTMLLang) + `" href="` +
				xmlEscape(base+l.Path(e.Loc)) + `"/>` + "\n")
		}
		b.WriteString(`    <xhtml:link rel="alternate" hreflang="x-default" href="` + xmlEscape(base+def.Path(e.Loc)) + `"/>` + "\n")
		if e.Lastmod != nil {
			b.WriteString("    <lastmod>" + e.Lastmod.UTC().Format("2006-01-02") + "</lastmod>\n")
		}
		b.WriteString("  </url>\n")
	}
	b.WriteString("</urlset>\n")
	// 内容变更频率低，给 CDN/代理一段可缓存窗口（与静态资源同一档 1h）。
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "application/xml; charset=utf-8", []byte(b.String()))
}

// xmlEscape 转义 XML 文本（路径是 slug 安全字符，host 可能带特殊字符）。
func xmlEscape(s string) string {
	var b strings.Builder
	if err := xml.EscapeText(&b, []byte(s)); err != nil {
		return s
	}
	return b.String()
}
