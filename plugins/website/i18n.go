package website

import (
	"embed"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	pi18n "nexadmin/pkg/i18n"
)

// 官网多语言：语言元数据 + 静态文案字典 + 数据库内容翻译都在这里。
// 语言清单唯一来源是平台 sys_language（LoadLanguages 同步进来）：后台新增/启停语言后
// 立即重建下表，公开页面经动态前缀分发获得 /<prefix> 路由、语言切换、hreflang 与 sitemap，免重启。
// locales/languages.json 与 locales/<code>.json 仅作为插件冷启动兜底字典（缺 <code>.json 回退默认字典）。

//go:embed locales/*
var localeFS embed.FS

// Language 是一种官网语言。Prefix 为空的语言走根路径（默认语言）。
type Language struct {
	Code       string `json:"code"`
	Label      string `json:"label"`
	Short      string `json:"short"`
	HTMLLang   string `json:"htmlLang"`
	OGLocale   string `json:"ogLocale"`
	Prefix     string `json:"prefix"`
	DateFormat string `json:"dateFormat"`
	Default    bool   `json:"default"`
}

var (
	languages     []Language
	defaultLang   Language
	dicts         = map[string]map[string]string{}
	langByCode    = map[string]Language{}
	langByAlias   = map[string]Language{}
	localeLoaded  bool
	displayLocale = "en-US" // 兜底语言（字典缺失时）

	// siteDefaultLang 是官网默认语言（占根路径、无前缀的那门），由站点设置 DefaultLang 决定；
	// siteDefaultAuto=true 表示根语言就是平台默认语言、首页按浏览器语言协商。
	// 与 defaultLang（内容原文语言，锚定发布门与机翻源）是两个概念，绝不能混用。
	siteDefaultLang Language
	siteDefaultAuto bool
	// releasedPrefix 记录站点默认语言切换后释放出来的旧前缀：老链接由 404 兜底 301 衔接。
	releasedPrefix string
	// siteDefaultPref 记录站点设置里的官网默认语言原始偏好（"" / "auto" / code）：
	// 语言清单热更新后按它重新应用根语言与前缀表，不把站点设置静默重置回平台默认。
	siteDefaultPref string
	// langMu 保护以上全部语言运行期变量：语言清单可在后台运行期保存，HTTP 请求并发读表。
	langMu sync.RWMutex
)

func init() { mustLoadLocales() }

func mustLoadLocales() {
	raw, err := localeFS.ReadFile("locales/languages.json")
	if err != nil {
		panic("website: 缺少 locales/languages.json: " + err.Error())
	}
	var fileLangs []Language
	if err := json.Unmarshal(raw, &fileLangs); err != nil {
		panic("website: locales/languages.json 解析失败: " + err.Error())
	}
	if err := applyLanguages(fileLangs); err != nil {
		panic("website: " + err.Error())
	}
}

// applyLanguages 用给定清单重建全局语言表与字典。
// 清单已由 core 校验并补全（见 core.NormalizeLanguages / sys_language），
// 官网不再重复实现一套规则——两份校验规则正是过去两边清单能各自跑偏的原因。
// 缺 locales/<code>.json 的语言回退默认语言字典：界面文案显示默认语言，内容翻译仍可单独录入。
func applyLanguages(list []Language) error {
	langMu.Lock()
	defer langMu.Unlock()
	var def Language
	for _, l := range list {
		if l.Default {
			def = l
		}
	}
	if def.Code == "" {
		return fmt.Errorf("语言清单里没有默认语言")
	}
	defaultDict, err := readDict(def.Code)
	if err != nil {
		return fmt.Errorf("默认语言字典缺失: %v", err)
	}

	nextDicts := make(map[string]map[string]string, len(list))
	for _, l := range list {
		d, err := readDict(l.Code)
		if err != nil {
			d = defaultDict
		}
		nextDicts[l.Code] = d
	}

	languages = list
	defaultLang = def
	dicts = nextDicts
	rebuildLangIndexLocked()
	localeLoaded = true
	// 冷启动 siteDefaultPref 为 ""（等同 auto/平台默认）；运行期热更新则保持站点已配置的官网默认语言。
	setSiteDefaultLocked(siteDefaultPref)
	return nil
}

// rebuildLangIndexLocked 按 languages 重建 code / 别名索引。调用方须持有 langMu 写锁。
func rebuildLangIndexLocked() {
	nextByCode := make(map[string]Language, len(languages))
	nextByAlias := make(map[string]Language, len(languages))
	for _, l := range languages {
		nextByCode[l.Code] = l
		nextByAlias[strings.ToLower(l.Code)] = l
		if l.Prefix != "" {
			nextByAlias[strings.ToLower(l.Prefix)] = l
		}
		nextByAlias[strings.ToLower(l.HTMLLang)] = l
		if base, _, ok := strings.Cut(l.Code, "-"); ok {
			if _, exists := nextByAlias[strings.ToLower(base)]; !exists {
				nextByAlias[strings.ToLower(base)] = l
			}
		}
	}
	langByCode = nextByCode
	langByAlias = nextByAlias
}

func readDict(code string) (map[string]string, error) {
	raw, err := localeFS.ReadFile("locales/" + code + ".json")
	if err != nil {
		return nil, err
	}
	var d map[string]string
	if err := json.Unmarshal(raw, &d); err != nil {
		return nil, err
	}
	return d, nil
}

// HasDict 报告内置字典是否存在（后台据���提示「界面文案将回退默认语言」）。
func HasDict(code string) bool {
	_, err := localeFS.ReadFile("locales/" + code + ".json")
	return err == nil
}

// Languages 返回全部语言（副本，调用方可安全排序/修改）。
func Languages() []Language {
	langMu.RLock()
	defer langMu.RUnlock()
	out := make([]Language, len(languages))
	copy(out, languages)
	return out
}

// DefaultLanguage 返回默认语言（内容原文锚点）。
func DefaultLanguage() Language {
	langMu.RLock()
	defer langMu.RUnlock()
	return defaultLang
}

// SiteDefaultLanguage 返回官网默认语言（占根路径、无前缀的那门）。
// 与 DefaultLanguage（内容原文语言，锚定发布门与机翻源）是两个概念：
// 站点设置「官网默认语言」只改公开站的显示与地址结构，不动原文锚点。
func SiteDefaultLanguage() Language {
	langMu.RLock()
	defer langMu.RUnlock()
	return siteDefaultLang
}

// SiteDefaultAuto 报告官网默认语言是否为「跟随浏览器」：根语言是平台默认，
// 首页由 langNegotiate 按 cookie / Accept-Language 协商。
func SiteDefaultAuto() bool {
	langMu.RLock()
	defer langMu.RUnlock()
	return siteDefaultAuto
}

// sitePrefixFor 给语言合成路径前缀：语基优先（zh-CN → zh），撞已有前缀退全码小写（zh_cn）。
func sitePrefixFor(code string, used map[string]bool) string {
	base := strings.ToLower(code)
	if i := strings.IndexByte(base, '-'); i > 0 {
		base = base[:i]
	}
	if !used[base] {
		return base
	}
	return strings.ToLower(strings.ReplaceAll(code, "-", "_"))
}

// SetSiteDefault 应用站点设置里的官网默认语言（plg_website_setting.default_lang）。
// 空 / auto：平台默认语言继续占根，首页按浏览器语言协商（siteDefaultAuto=true）。
// 具体语言：该语言独占根路径，原平台默认语言在运行期语言表里合成前缀（语基，如 /zh）——
// 只改官网自己的运行期表，sys_language 与平台校验（默认语言不许有前缀）都不受影响。
// 运行期动态生效：无前缀路由按 SiteDefaultLanguage 每次请求取值，带前缀走动态分发，无需重启。
// 原文语言锚点（defaultLang 与 Language.Default）绝不动：发布门与机翻源不受显示默认影响。
func SetSiteDefault(code string) {
	langMu.Lock()
	defer langMu.Unlock()
	code = strings.TrimSpace(code)
	siteDefaultPref = code
	setSiteDefaultLocked(code)
}

func setSiteDefaultLocked(code string) {
	code = strings.TrimSpace(code)
	releasedPrefix = ""
	if code == "" || code == "auto" || code == defaultLang.Code {
		siteDefaultLang, siteDefaultAuto = defaultLang, true
		return
	}
	target, ok := languageByCodeLocked(code)
	if !ok {
		// 清单里没有的语言（如停用后再启动）：回落平台默认，别让站点断线。
		siteDefaultLang, siteDefaultAuto = defaultLang, true
		return
	}
	siteDefaultAuto = false
	used := map[string]bool{}
	for _, it := range languages {
		if it.Code != target.Code {
			used[it.Prefix] = true
		}
	}
	out := make([]Language, len(languages))
	for i, it := range languages {
		switch {
		case it.Code == target.Code:
			releasedPrefix = it.Prefix
			it.Prefix = ""
		case it.Code == defaultLang.Code:
			it.Prefix = sitePrefixFor(it.Code, used)
		}
		out[i] = it
	}
	languages = out
	siteDefaultLang = target
	rebuildLangIndexLocked()
}

// releasedRedirectPath 把已释放旧前缀的链接归到去前缀地址；不是旧前缀路径返回空串。
// 根路径语言已换人，老收藏/旧索引链接经这里 301 衔接，而不是直接落 404。
func releasedRedirectPath(p string) string {
	langMu.RLock()
	defer langMu.RUnlock()
	if releasedPrefix == "" {
		return ""
	}
	if p == "/"+releasedPrefix {
		return "/"
	}
	if strings.HasPrefix(p, "/"+releasedPrefix+"/") {
		return p[len(releasedPrefix)+1:]
	}
	return ""
}

// LanguageByPrefix 按非默认语言的路径前缀精确匹配启用语言（动态前缀分发用）。
func LanguageByPrefix(prefix string) (Language, bool) {
	if prefix == "" {
		return Language{}, false
	}
	langMu.RLock()
	defer langMu.RUnlock()
	if prefix == siteDefaultLang.Prefix {
		return Language{}, false // 站点默认语言占无前缀根路径
	}
	for _, l := range languages {
		if l.Prefix != "" && l.Prefix == prefix && l.Code != siteDefaultLang.Code {
			return l, true
		}
	}
	return Language{}, false
}

// LanguageByCode 精确或大小写不敏感匹配语言 code。
func LanguageByCode(code string) (Language, bool) {
	langMu.RLock()
	defer langMu.RUnlock()
	return languageByCodeLocked(code)
}

func languageByCodeLocked(code string) (Language, bool) {
	if l, ok := langByCode[code]; ok {
		return l, true
	}
	key := strings.ToLower(strings.TrimSpace(code))
	if l, ok := langByAlias[key]; ok {
		return l, true
	}
	// en-GB 这类未配置的变体退回语言基码（en → en-US）。
	if base, _, found := strings.Cut(key, "-"); found {
		l, ok := langByAlias[base]
		return l, ok
	}
	return Language{}, false
}

func languageOr(code string) Language {
	langMu.RLock()
	defer langMu.RUnlock()
	return languageOrLocked(code)
}

func languageOrLocked(code string) Language {
	if l, ok := languageByCodeLocked(code); ok {
		return l
	}
	return defaultLang
}

func tr(code, key string) string {
	langMu.RLock()
	defer langMu.RUnlock()
	return trLocked(code, key)
}

func trLocked(code, key string) string {
	if code == "" {
		code = defaultLang.Code
	}
	if localeLoaded {
		if d := dicts[code]; d != nil {
			if v, ok := d[key]; ok {
				return v
			}
		}
		// 语言变体缺键时退回语言基码（en-GB → en-US 之类由 alias 处理）。
		if l, ok := languageByCodeLocked(code); ok {
			if base, _, found := strings.Cut(l.Code, "-"); found {
				if d := dicts[base]; d != nil {
					if v, ok := d[key]; ok {
						return v
					}
				}
			}
		}
		if d := dicts[displayLocale]; d != nil {
			if v, ok := d[key]; ok {
				return v
			}
		}
		if d := dicts[defaultLang.Code]; d != nil {
			if v, ok := d[key]; ok {
				return v
			}
		}
	}
	return key
}

func trf(code, key string, args ...any) string {
	return fmt.Sprintf(tr(code, key), args...)
}

// trn 按数量选择单复数文案：n==1 取 <key>.one，其余取 <key>.other；字典里缺该复数键时退回 <key>。
// 与模板里的 {{.TN}} 同一口径，供服务端自己拼文案时复用（如评分 AJAX 返回的 note）。
func trn(code, key string, n any, args ...any) string {
	l := languageOr(code)
	one := false
	switch x := n.(type) {
	case int:
		one = x == 1
	case int64:
		one = x == 1
	case float64:
		one = x == 1
	}
	k := key + ".other"
	if one {
		k = key + ".one"
	}
	langMu.RLock()
	d := dicts[l.Code]
	_, exists := d[k]
	langMu.RUnlock()
	if d != nil && !exists {
		k = key
	}
	return trf(l.Code, k, args...)
}

// ---- 请求语言 ----

const langCookie = "nex_site_lang"

// langContextKey 存当前请求语言 code；命中 /<prefix> 动态前缀或协商出的语言。
const langContextKey = "website_lang"

// LanguageMiddleware 给带语言前缀的路由组设置语言，并记住访客选择。
func LanguageMiddleware(l Language) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Set(langContextKey, l.Code)
		// 覆盖框架按 Accept-Language 协商出的 Content-Language：官网语言由 URL 决定。
		c.Header("Content-Language", l.HTMLLang)
		setLangCookie(c, l.Code)
		c.Next()
	}
}

// LanguageContext 只固定当前请求的语言，不改写 cookie（默认语言分组用）。
func LanguageContext(l Language) gin.HandlerFunc {
	return LanguageContextFunc(func() Language { return l })
}

// LanguageContextFunc 与 LanguageContext 相同，但每次请求调用 get 动态取语言，
// 用于站点默认语言运行期切换后根路径立刻跟随（不写 cookie）。
func LanguageContextFunc(get func() Language) gin.HandlerFunc {
	return func(c *gin.Context) {
		l := get()
		c.Set(langContextKey, l.Code)
		c.Header("Content-Language", l.HTMLLang)
		c.Next()
	}
}

// langOf 取路由组固定的语言；未固定时用默认语言。
// 注意：不能把 cookie 当成页面语言——/news 这类无前缀 URL 必须稳定渲染默认语言，
// 否则同一 URL 会随 cookie 返回不同语言，canonical 也会漂移。
func langOf(c *gin.Context) Language {
	if v, ok := c.Get(langContextKey); ok {
		if code, ok := v.(string); ok {
			return languageOr(code)
		}
	}
	return DefaultLanguage()
}

// preferredLang 用于语言中立的端点（下载失败页、评分回跳）：优先访客记住的语言。
func preferredLang(c *gin.Context) Language {
	if ck, err := c.Cookie(langCookie); err == nil {
		if l, ok := LanguageByCode(ck); ok {
			return l
		}
	}
	return langOf(c)
}

func setLangCookie(c *gin.Context, code string) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: langCookie, Value: code, Path: "/",
		MaxAge: 365 * 24 * 3600, HttpOnly: true,
		SameSite: http.SameSiteLaxMode, Secure: requestHTTPS(c),
	})
}

func requestHTTPS(c *gin.Context) bool {
	return c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
}

// langNegotiate 处理 ?lang= 切换与首页的语言协商；只挂在默认（无前缀）分组上。
func langNegotiate(c *gin.Context) {
	siteLang := SiteDefaultLanguage()
	auto := SiteDefaultAuto()
	if q := strings.TrimSpace(c.Query("lang")); q != "" {
		if l, ok := LanguageByCode(q); ok {
			setLangCookie(c, l.Code)
			route := stripLangPrefix(c.Request.URL.Path)
			// 根语言的路径就地渲染，不经 302 回跳：回跳要把语言交给 cookie，
			// 而 cookie 写不进去或被并发覆盖时，下一条 "/" 会按旧 cookie 把访客送去
			// 别的语言——点了「首页」却看到别的语言正是这条路。URL 已点明语言就别再问 cookie。
			if l.Code == siteLang.Code && route == c.Request.URL.Path {
				c.Next()
				return
			}
			vals := c.Request.URL.Query()
			vals.Del("lang")
			target := l.Path(route)
			if enc := vals.Encode(); enc != "" {
				target += "?" + enc
			}
			c.Redirect(http.StatusFound, target)
			c.Abort()
			return
		}
	}
	// 只对首页做协商：深链保持访客点进来的那个 URL。
	if c.Request.URL.Path == "/" {
		if ck, err := c.Cookie(langCookie); err == nil {
			// 记住的语言优先：回跳到访客上次选的语言。
			if l, ok := LanguageByCode(ck); ok && l.Code != siteLang.Code {
				c.Redirect(http.StatusFound, l.Home())
				c.Abort()
				return
			}
		} else if auto {
			// 跟随浏览器：cookie 还没有时按 Accept-Language 挑一门（没匹配就留在根语言）。
			// 302 而不是 301：浏览器语言会变，搜索引擎也不该把协商结果当规范地址——
			// 规范地址由 hreflang alternates 与根页面自己的 canonical 声明。
			if l, ok := negotiateAcceptLanguage(c.GetHeader("Accept-Language")); ok && l.Code != siteLang.Code {
				setLangCookie(c, l.Code)
				c.Redirect(http.StatusFound, l.Home())
				c.Abort()
				return
			}
		}
	}
	c.Next()
}

// negotiateAcceptLanguage 按 q 值挑出浏览器最想要的语言（包含默认语言）。
// 返回的 ok=true 但 Default=true 时，表示访客本来就偏好默认语言，不该提示切换。
func negotiateAcceptLanguage(header string) (Language, bool) {
	best := Language{}
	bestQ := -1.0
	for _, part := range strings.Split(header, ",") {
		fields := strings.Split(strings.TrimSpace(part), ";")
		tag := strings.ToLower(strings.TrimSpace(fields[0]))
		if tag == "" || tag == "*" {
			continue
		}
		q := 1.0
		for _, f := range fields[1:] {
			f = strings.TrimSpace(f)
			if v, ok := strings.CutPrefix(f, "q="); ok {
				if parsed, err := strconv.ParseFloat(v, 64); err == nil {
					q = parsed
				}
			}
		}
		if q <= 0 {
			continue
		}
		l, ok := LanguageByCode(tag)
		if !ok {
			continue
		}
		// 同 q 时保留靠前的条目（浏览器把更偏好的语言写在前面）。
		if q > bestQ {
			best, bestQ = l, q
		}
	}
	return best, best.Code != ""
}

// suggestLanguage 判断根语言首页是否该给访客一个切换提示：
// 已显式选过语言（有 cookie）或浏览器本来就偏好根语言时不提示。
// auto 模式下可匹配的浏览器语言已被 302 直达，这里只兜「清单里没有的语言」。
func suggestLanguage(c *gin.Context) (Language, bool) {
	if c.Request.URL.Path != "/" {
		return Language{}, false
	}
	if _, err := c.Cookie(langCookie); err == nil {
		return Language{}, false
	}
	l, ok := negotiateAcceptLanguage(c.GetHeader("Accept-Language"))
	if !ok || l.Code == SiteDefaultLanguage().Code {
		return Language{}, false
	}
	return l, true
}

// stripLangPrefix 去掉路径里的语言前缀（/en/plugins → /plugins，/en → /）。
func stripLangPrefix(p string) string {
	langMu.RLock()
	defer langMu.RUnlock()
	for _, l := range languages {
		if l.Prefix == "" {
			continue
		}
		if p == "/"+l.Prefix {
			return "/"
		}
		if strings.HasPrefix(p, "/"+l.Prefix+"/") {
			return p[len(l.Prefix)+1:]
		}
	}
	return p
}

// Home 返回该语言首页路径。
func (l Language) Home() string {
	if l.Prefix == "" {
		return "/"
	}
	return "/" + l.Prefix
}

// Path 给站内绝对路径加语言前缀（保留 query；"" / "/" 归一到首页）。
func (l Language) Path(p string) string {
	if p == "" {
		p = "/"
	}
	if !strings.HasPrefix(p, "/") {
		return p
	}
	path, query, hasQuery := strings.Cut(p, "?")
	if path == "" {
		path = "/"
	}
	if l.Prefix != "" {
		if path == "/" {
			path = "/" + l.Prefix
		} else {
			path = "/" + l.Prefix + path
		}
	}
	if hasQuery {
		return path + "?" + query
	}
	return path
}

// nonLocalizedPaths 是不做语言前缀的站内路径：静态资源、后台 SPA、协议端点与包下载。
func isNonLocalizedPath(p string) bool {
	path, _, _ := strings.Cut(p, "?")
	for _, pre := range []string{"/website-assets/", "/api/", "/admin"} {
		if strings.HasPrefix(path, pre) {
			return true
		}
	}
	switch path {
	case "/healthz", "/sitemap.xml", "/robots.txt", "/plugins/index.json", "/plugins/signing-key.pub":
		return true
	}
	if strings.HasPrefix(path, "/plugins/") {
		for _, suffix := range []string{"/download", "/download.sha256", "/download.sig"} {
			if strings.HasSuffix(path, suffix) {
				return true
			}
		}
	}
	return false
}

// ---- 日期 ----

func formatDate(l Language, v any) string {
	var t time.Time
	switch x := v.(type) {
	case time.Time:
		t = x
	case *time.Time:
		if x == nil {
			return ""
		}
		t = *x
	default:
		return ""
	}
	layout := l.DateFormat
	if layout == "" {
		layout = "2006-01-02"
	}
	return t.Local().Format(layout)
}

// ---- 数据库内容翻译 ----
//
// 译文文档、字段白名单、完成度与按语言发布的算法都在 pkg/i18n；
// 这里只剩官网自己的两件事：把本站语言表适配成 pkg 要的 Locales，
// 以及每类内容「哪些字段可翻译」的清单。

// siteLocales 把官网运行期语言表适配成 pkg/i18n 的 Locales 视图。
type siteLocales struct{}

func (siteLocales) All() []pi18n.Language {
	all := Languages()
	out := make([]pi18n.Language, 0, len(all))
	for _, l := range all {
		out = append(out, pi18n.Language{Code: l.Code, Default: l.Default})
	}
	return out
}

func (siteLocales) Resolve(code string) (pi18n.Language, bool) {
	l, ok := LanguageByCode(code)
	if !ok {
		return pi18n.Language{}, false
	}
	return pi18n.Language{Code: l.Code, Default: l.Default}, true
}

// translations 取某语言的字段译文（含语基回退）；nil 表示整篇回退原文。
func translations(raw, code string) map[string]string {
	return pi18n.ParseDoc(raw).For(code)
}

func (set *Setting) localize(code string) {
	tr := translations(set.I18nJSON, code)
	set.SiteDesc = pi18n.Pick(tr, "siteDesc", set.SiteDesc)
	set.HomeTitle = pi18n.Pick(tr, "homeTitle", set.HomeTitle)
	set.HomeSubtitle = pi18n.Pick(tr, "homeSubtitle", set.HomeSubtitle)
	set.HomeCTALabel = pi18n.Pick(tr, "homeCtaLabel", set.HomeCTALabel)
	set.SeoKeywords = pi18n.Pick(tr, "seoKeywords", set.SeoKeywords)
	set.FooterNote = pi18n.Pick(tr, "footerNote", set.FooterNote)
}

func (n *Nav) localize(code string) {
	tr := translations(n.I18nJSON, code)
	n.Label = pi18n.Pick(tr, "label", n.Label)
	n.Description = pi18n.Pick(tr, "description", n.Description)
}

func (f *Feature) localize(code string) {
	tr := translations(f.I18nJSON, code)
	f.Title = pi18n.Pick(tr, "title", f.Title)
	f.Description = pi18n.Pick(tr, "description", f.Description)
}

func (f *Faq) localize(code string) {
	tr := translations(f.I18nJSON, code)
	f.Question = pi18n.Pick(tr, "question", f.Question)
	f.Answer = pi18n.Pick(tr, "answer", f.Answer)
}

// translated 判断某语言是否真的录过译文：For 只做完整码/语基匹配，不会回退原文，
// 所以可以用它把未翻译的 FAQ 挡在非默认语言之外，而不是让中文问答混进英文站。
func (f *Faq) translated(code string) bool {
	return translations(f.I18nJSON, code) != nil
}

func (c *Category) localize(code string) {
	tr := translations(c.I18nJSON, code)
	c.Title = pi18n.Pick(tr, "title", c.Title)
}

func (c *ProductCategory) localize(code string) {
	tr := translations(c.I18nJSON, code)
	c.Title = pi18n.Pick(tr, "title", c.Title)
}

func (p *Post) localize(code string) {
	tr := translations(p.I18nJSON, code)
	p.Title = pi18n.Pick(tr, "title", p.Title)
	p.Summary = pi18n.Pick(tr, "summary", p.Summary)
	p.SeoTitle = pi18n.Pick(tr, "seoTitle", p.SeoTitle)
	p.SeoDesc = pi18n.Pick(tr, "seoDesc", p.SeoDesc)
	p.Content = pi18n.Pick(tr, "content", p.Content)
}

func (p *Page) localize(code string) {
	tr := translations(p.I18nJSON, code)
	p.Title = pi18n.Pick(tr, "title", p.Title)
	p.SeoTitle = pi18n.Pick(tr, "seoTitle", p.SeoTitle)
	p.SeoDesc = pi18n.Pick(tr, "seoDesc", p.SeoDesc)
	p.Content = pi18n.Pick(tr, "content", p.Content)
}

func (p *Product) localize(code string) {
	tr := translations(p.I18nJSON, code)
	p.Title = pi18n.Pick(tr, "title", p.Title)
	p.Keywords = pi18n.Pick(tr, "keywords", p.Keywords)
	p.Summary = pi18n.Pick(tr, "summary", p.Summary)
	p.SeoTitle = pi18n.Pick(tr, "seoTitle", p.SeoTitle)
	p.SeoDesc = pi18n.Pick(tr, "seoDesc", p.SeoDesc)
	p.Content = pi18n.Pick(tr, "content", p.Content)
}

// 各内容的可翻译字段白名单：Max=0 表示不限长度，Rich 表示按富文本清洗后入库。
// 这是官网的内容模型，所以留在插件里；算法在 pkg/i18n。
var (
	settingI18nFields = pi18n.Fields{
		"siteDesc": {Max: 300}, "homeTitle": {Max: 200}, "homeSubtitle": {Max: 500},
		"homeCtaLabel": {Max: 64}, "seoKeywords": {Max: 300}, "footerNote": {Max: 300},
	}
	navI18nFields     = pi18n.Fields{"label": {Max: 64}, "description": {Max: 200}}
	featureI18nFields = pi18n.Fields{
		"title": {Max: 128}, "description": {Max: 500},
	}
	pageI18nFields = pi18n.Fields{
		"title": {Max: 200}, "seoTitle": {Max: 200}, "seoDesc": {Max: 300}, "content": {Rich: true},
	}
	postI18nFields = pi18n.Fields{
		"title": {Max: 200}, "summary": {Max: 500}, "seoTitle": {Max: 200}, "seoDesc": {Max: 300}, "content": {Rich: true},
	}
	productI18nFields = pi18n.Fields{
		"title": {Max: 200}, "keywords": {Max: 300}, "summary": {Max: 500},
		"seoTitle": {Max: 200}, "seoDesc": {Max: 300}, "content": {Rich: true},
	}
	faqI18nFields             = pi18n.Fields{"question": {Max: 300}, "answer": {Max: 5000}}
	categoryI18nFields        = pi18n.Fields{"title": {Max: 100}}
	productCategoryI18nFields = pi18n.Fields{"title": {Max: 100}}
)

// i18nJSON 只用于 seed/backfill 的编译期常量，序列化不会失败。
func i18nJSON(fields map[string]map[string]string) string {
	if len(fields) == 0 {
		return ""
	}
	b, _ := json.Marshal(fields)
	return string(b)
}

// ---- 按语言发布 ----
//
// 判定算法在 pkg/i18n（Translatable / NormalizePublish / Published），官网只提供语言表与字段白名单。
// 闸门必须在服务端：只在前端禁用开关的话，直接写接口就能把「伪装成日语的中文页」放回索引。

// visibleLanguages 返回这条内容已发布的语言，顺序沿用配置顺序。
// 详情页的 hreflang、og:locale:alternate 和语言切换器都遍历它：未发布的语言不能出现在
// 这些位置，否则等于告诉搜索引擎「这个中文页还有个日语版」，而那个地址其实 404。
func visibleLanguages(published bool, publishedJSON string) []Language {
	all := Languages()
	out := make([]Language, 0, len(all))
	for _, l := range all {
		if pi18n.Published(published, publishedJSON, l.Code, siteLocales{}) {
			out = append(out, l)
		}
	}
	return out
}
