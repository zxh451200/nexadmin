package website

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// 多语言前缀的动态路由：
// 根引擎只在启动时注册无前缀页面（站点默认语言占根）与机器入口；非默认语言的 /<prefix> 页面
// 统一放进隔离子引擎 langEngine（内部用 /:prefix 参数段，不与任何根路径静态段冲突），
// 由 core.SetSiteLanguageDispatch 挂在根 NoRoute 最前面按当前内存语言表分发。
//
// 这样绕开 Gin「引擎装配后不允许增删路由」的限制：后台改语言清单、启停语言、改前缀、
// 改官网默认语言都只需更新运行期语言表（i18n.go 有 langMu 读写锁保护），下一请求立即生效。

// buildLangSubEngine 构建非默认语言前缀子引擎。限流、浏览统计、gzip 中间件与无前缀 pub 完全同源共享。
func buildLangSubEngine(site *siteHandler, pageGate *ipGate, viewMW, zipMW gin.HandlerFunc) *gin.Engine {
	sub := gin.New()
	sub.RedirectTrailingSlash = true
	sub.HandleMethodNotAllowed = false
	// 子引擎不单独装 Recovery：HandleContext 在根引擎 NoRoute 内同步调用，panic 由根引擎全局 Recovery 统一兜底。

	sub.Use(pageGate.Middleware(), viewMW)
	sub.Use(func(c *gin.Context) {
		// 注意不能读 c.Param("prefix")：落到 sub.NoRoute 的路径没有匹配参数，首段必须从 URL 解析。
		seg := strings.SplitN(strings.TrimPrefix(c.Request.URL.Path, "/"), "/", 2)[0]
		l, ok := LanguageByPrefix(seg)
		if !ok {
			// 语言刚被停用、前缀刚被改走：渲染对应 404（命中 releasedPrefix 时 notFoundPage 内部 301）。
			c.Abort()
			if !site.notFoundPage(c) {
				c.Status(http.StatusNotFound)
			}
			return
		}
		c.Set(langContextKey, l.Code)
		c.Header("Content-Language", l.HTMLLang)
		setLangCookie(c, l.Code)
		c.Next()
	}, zipMW)

	site.registerPages(sub.Group("/:prefix"), true)
	sub.NoRoute(func(c *gin.Context) {
		if !site.notFoundPage(c) {
			c.Status(http.StatusNotFound)
		}
	})
	return sub
}

// dispatchLanguagePrefix 供核心 NoRoute 调用：首段命中当前生效的非默认语言前缀时接管请求。
// 返回 false 表示与语言前缀无关，交回静态资源查找、官网 404 / 后台跳转等既有逻辑。
func (h *siteHandler) dispatchLanguagePrefix(c *gin.Context) bool {
	if h.langEngine == nil {
		return false
	}
	if h.pluginActive != nil && !h.pluginActive() {
		return false
	}
	p := c.Request.URL.Path
	if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/admin") {
		return false
	}
	seg := strings.SplitN(strings.TrimPrefix(p, "/"), "/", 2)[0]
	if _, ok := LanguageByPrefix(seg); !ok {
		return false
	}
	h.langEngine.HandleContext(c)
	return true
}
