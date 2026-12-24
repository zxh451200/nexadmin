package core

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/contrib/instrumentation/github.com/gin-gonic/gin/otelgin"
	"go.uber.org/zap"

	"nexadmin/core/apidoc"
	"nexadmin/core/auth"
	"nexadmin/core/cache"
	"nexadmin/core/cluster"
	"nexadmin/core/config"
	"nexadmin/core/ctl"
	"nexadmin/core/database"
	"nexadmin/core/i18n"
	"nexadmin/core/mcp"
	"nexadmin/core/metrics"
	"nexadmin/core/middleware"
	"nexadmin/core/notify"
	"nexadmin/core/openapi"
	"nexadmin/core/response"
	"nexadmin/core/secret"
	"nexadmin/core/setup"
	"nexadmin/core/tenant"
	"nexadmin/core/tracing"
	"nexadmin/core/ws"
	"nexadmin/pkg/apistat"
	"nexadmin/pkg/idgen"
)

const contractAPIPrefix = "/api/v1"
const contractAdminPrefix = "/admin"

// Perm 是普通 Gin 中间件：要求登录并拥有权限点，同时把权限点登记到框架。
func Perm(code string) gin.HandlerFunc {
	auth.RegisterPerm(code)
	h := middleware.Perm(code)
	apidoc.RecordPerm(code, h) // 接口文档按中间件实例找回路由的权限码
	return h
}

// IsPlatformCaller 判断本次请求是不是平台级调用方：超管，或落在默认租户上下文里。
// 给「平台共享表」的写入口用（表里没有 tenant_id，一行服务所有租户）：
// 权限点回答的是「能不能用这个模块」，回答不了「能不能改所有租户共用的那一行」。
// 判据本身在 tenant.IsPlatformCallerID（单源），auth.User.IsPlatform 与通知侧的收件人筛选都走它。
// 注意「账号没有租户」与「context 里没有租户」不是一回事：前者按解析链兜底算平台内（默认租户），
// 后者说明租户中间件根本没跑过——那是接线错误，一律拒，不给放行。
func IsPlatformCaller(c *gin.Context) bool {
	if cl := auth.ClaimsFrom(c); cl != nil && cl.Super {
		return true
	}
	tid, ok := tenant.From(c.Request.Context())
	if !ok {
		return false
	}
	return tenant.IsPlatformCallerID(tid, false)
}

// RequirePlatform 是 IsPlatformCaller 的中间件形态，平台共享表的写路由挂它。
func RequirePlatform() gin.HandlerFunc {
	return requirePlatform("error.platform_only")
}

// RequirePlatformFeature 把整个插件后台只留给平台级调用方。和 RequirePlatform 的差别不是松紧，
// 是暴露面：这类插件的表一张都没有 tenant_id（在线客服的会话与消息、官网的留言与内容），
// 一次列表或一次导出就把别的租户的客户记录整批带走——那只挡写入口不够，读也要挡。
// 单租户部署（客户买回去只有一个默认租户）里所有人都算平台调用方，这条闸不改任何行为；
// 它只在多租户下生效。真要按租户开放，得先给这些表补 tenant_id 并给匿名进线补归属。
func RequirePlatformFeature() gin.HandlerFunc {
	return requirePlatform("error.platform_only_feature")
}

func requirePlatform(errKey string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if IsPlatformCaller(c) {
			c.Next()
			return
		}
		// 文案要指得清路：这里的 403 不是「你没权限用这个模块」，是「这一份所有租户共用，
		// 轮不到你改/看」——只回笼统的 forbidden，租户管理员会以为自己权限配错了而去翻角色。
		response.Fail(c, response.Forbidden(errKey))
	}
}

// Desc 为路由提供面向 OpenAPI、MCP 和 AI 工具目录的简短描述。
func Desc(summary string) gin.HandlerFunc {
	h := func(c *gin.Context) { c.Next() }
	apidoc.RecordDesc(strings.TrimSpace(summary), h)
	return h
}

// apiBodyLimit 是 /api/v1 JSON 请求体的默认上限：富文本公告、BPMN 建模 XML 等合法负载
// 距它还有数量级余量；上传类端点走 multipart 或 tus，不在此限内。
const apiBodyLimit = 2 << 20

func (a *App) newEngine() *gin.Engine {
	e := gin.New()
	ConfigureClientIP(e, a.cfg.Server.TrustedProxies, a.log)
	if !a.cfg.IsProduction() { // dev 模式 CORS 对任意 Origin 反射（前端 vite 开发服务器依赖）；生产部署漏配 app.env=production 时在这里提醒
		a.log.Warn("dev mode: CORS reflects any Origin and dev conveniences are on; set app.env=production for deployments",
			zap.Strings("cors_origins", a.cfg.Server.CORSOrigins))
	}
	// RequestID 挂最前：/healthz、官网公开页、静态资源都带 X-Request-ID，Logger 与后续链路都取得到。
	e.Use(middleware.RequestID(), metrics.Middleware(), middleware.Recovery(a.log), middleware.Logger(a.log),
		middleware.SecurityHeaders(a.cfg.Server.HSTS), middleware.CORS(!a.cfg.IsProduction(), a.cfg.Server.CORSOrigins...), middleware.I18n(i18n.Default()))

	// OpenTelemetry tracing 中间件：仅在启用时挂载
	if tracing.Enabled() {
		e.Use(otelgin.Middleware("nexadmin"))
	}
	// 接口统计挂引擎级（apistat.InstallEngine）：覆盖全部入口，包括先于模块注册的 core /auth/* 等；
	// 探针、/metrics、/ws 与本机关停接口不计入业务接口统计（关停接口路径常量在 ctl，由这里传入）。
	apistat.InstallEngine(e, ctl.ShutdownPath)
	return e
}

// ConfigureClientIP 决定 c.ClientIP()（“真实客户端 IP”，限流 / 登录日志 / IP 白名单都用它）的取值：
// trusted 为空 = 不信任任何代理，只用 TCP 对端地址；否则对端地址在 trusted 内时才采信
// X-Forwarded-For / X-Real-IP，并取其中最右一个不在 trusted 内的地址。
// 注意：需要“对端是不是本机”的判定（setup、/metrics、关停接口）一律直接读 RemoteAddr，不要用 ClientIP。
func ConfigureClientIP(e *gin.Engine, trusted []string, log *zap.Logger) {
	e.ForwardedByClientIP = true
	e.RemoteIPHeaders = []string{"X-Forwarded-For", "X-Real-IP"}
	var list []string
	for _, s := range trusted {
		if s = strings.TrimSpace(s); s != "" {
			list = append(list, s)
		}
	}
	if err := e.SetTrustedProxies(list); err != nil { // 配置加载时已校验过格式，这里只是兜底
		if log != nil {
			log.Error("invalid server.trusted_proxies, trusting no proxy", zap.Error(err))
		}
		_ = e.SetTrustedProxies(nil)
	}
}

// commonRoutes 是两种模式都有的公开路由：/healthz、系统状态、语言清单。
func (a *App) commonRoutes(e *gin.Engine, api *gin.RouterGroup, probes []*healthProbe) {
	registerHealth(e, probes, a.log)
	a.registerMetricsRoute(e)
	a.registerShutdown(e)
	api.GET("/system/status", func(c *gin.Context) {
		// instanceId 每次进程启动不同：市场自重启后，前端据此确认等到的是新进程而不是尚未退出的旧进程。
		// demo 供前端显示「演示模式」徽标；演示凭据只在 demo 开启时下发（演示站凭据本就公开，
		// 但关闭演示模式时绝不能把它们带出后端）。
		status := gin.H{"initialized": a.initialized.Load(), "instanceId": InstanceID(), "demo": a.cfg.Demo.Enabled}
		if a.cfg.Demo.Enabled {
			if a.cfg.Demo.Account != "" {
				status["account"] = a.cfg.Demo.Account
			}
			if a.cfg.Demo.Password != "" {
				status["password"] = a.cfg.Demo.Password
			}
		}
		response.OK(c, status)
	})
	api.GET("/i18n/languages", func(c *gin.Context) {
		response.OK(c, i18n.Default().Languages())
	})
}

// buildSetup 装配“未初始化”模式：只有向导、状态和健康检查，其余 /api 一律 503 NOT_INITIALIZED。
func (a *App) buildSetup(r *setup.Runner) *gin.Engine {
	e := a.newEngine()
	api := e.Group(contractAPIPrefix)
	// 向导阶段的 JSON 负载同样封顶（此时没有 /files 等上传端点，无需豁免）。
	api.Use(middleware.MaxBody(apiBodyLimit))
	a.commonRoutes(e, api, nil)
	// 向导阶段没有正式缓存，限流计数放一个进程内的 memory cache。
	if sc, err := cache.New(config.Cache{Driver: "memory"}); err == nil {
		a.addCloser(func() { _ = sc.Close() })
		r.Register(api.Group("/setup", middleware.RateLimitRule(sc, a.log, a.cfg.RateLimit, "setup", middleware.ByIP())))
	} else {
		r.Register(api.Group("/setup"))
	}
	serve := staticHandler(a.static)
	e.NoRoute(func(c *gin.Context) {
		if serve(c) {
			return
		}
		p := c.Request.URL.Path
		if p == "/api" || strings.HasPrefix(p, "/api/") {
			response.Fail(c, response.NotInitialized())
			return
		}
		if redirectLegacyAdmin(c) {
			return
		}
		// 向导阶段官网还没起来：根路径直接去后台向导。
		if p == "/" {
			c.Redirect(http.StatusFound, AdminPrefix+"/")
			return
		}
		response.Fail(c, response.NotFound("error.not_found"))
	})
	return e
}

// buildFull 装配完整路由：连库、缓存、鉴权，再逐个注册模块。
// 向导路由在这里根本不注册，所以已初始化后 /setup/* 一律 404。
func (a *App) buildFull() (*gin.Engine, error) {
	cfg := a.cfg
	// 缓存与 node_id 租约放在连库、迁移之前：迁移 / 补种出厂数据也会生成雪花 ID，要先确认 node_id 没有被别的实例占用。
	ch, err := cache.New(cfg.Cache)
	if err != nil {
		return nil, err
	}
	a.addCloser(func() { _ = ch.Close() })
	ch = metrics.WrapCache(ch) // 命中 / 错误计数；仍实现 cache.Counter
	// node_id：>=0 用手工配置（租约校验重复）；-1 自动从 0..1023 抢一个空闲号（需共享缓存）。
	nodeID := cfg.Database.NodeID
	var lease *cluster.Lease
	if nodeID < 0 {
		lease, nodeID, err = cluster.AcquireAutoNodeLease(context.Background(), ch, a.log)
	} else {
		lease, err = cluster.AcquireNodeLease(context.Background(), ch, nodeID, a.log)
	}
	if err != nil {
		return nil, err
	}
	a.addCloser(lease.Release) // 后注册先执行：先释放租约，再关缓存
	if err := idgen.Init(int64(nodeID)); err != nil {
		return nil, err
	}
	bus := cluster.New(ch, a.log)
	a.addCloser(bus.Close)
	a.addCloser(cluster.WireTenant(bus))
	db, err := database.Open(cfg.Database)
	if err != nil {
		return nil, err
	}
	a.addCloser(func() { _ = database.Close(db) })
	if err := a.prepareData(db); err != nil { // 迁移 + 补种出厂数据，升级后重启即可用
		return nil, err
	}
	// 语言清单以 sys_language 为准（首次启动用 config.yaml 播种）：必须早于模块注册，
	// 官网要按清单里的前缀注册公开站路由。
	if err := a.reloadLanguages(db); err != nil {
		return nil, err
	}
	a.registerMetricSources(db)
	if err := secret.InitDefaultWithAlgorithm(cfg.DataDir, cfg.Secret.Algorithm); err != nil { // 静态加密主密钥：NEXADMIN_SECRET_KEY 或 data/secret.key；算法见 secret.algorithm
		return nil, err
	}
	svc, err := auth.NewService(cfg, ch)
	if err != nil {
		return nil, err
	}
	if a.provider != nil {
		svc.SetProvider(a.provider)
	}
	auth.SetDefault(svc)

	resolver := a.resolver
	if resolver == nil {
		lookup := a.lookup
		if lookup == nil { // 默认装配：按租户 domain 字段查（租户模块注册来源后生效）；WithDomainLookup 可覆盖
			lookup = tenant.DefaultDomainLookup
		}
		resolver = middleware.DefaultTenantResolver(lookup)
	}

	e := a.newEngine()

	// WebSocket hub:所有插件的实时推送共用一条 WS 连接(见 core/ws)。
	wsHub := ws.NewHub(0)
	ws.SetDefault(wsHub)
	ws.Wire(bus, wsHub)
	e.GET("/ws", ws.NewHandler(wsHub, svc).Handle)
	api := e.Group(contractAPIPrefix)
	// 演示站写保护（config demo.enabled，默认关）：registry 始终创建，
	// 插件用 Deps.DemoAllow 注册的放行条目在未开启时也只是写进一张没人查的表。
	demoReg := middleware.NewDemoRegistry(middleware.DemoBuiltinAllow(contractAPIPrefix)...)
	demoReg.Allow(cfg.Demo.Allow...)
	if cfg.Demo.Enabled {
		if a.cfg.IsProduction() { // 演示模式会在匿名 GET /api/v1/system/status 下发演示账号口令，生产开启几乎总是误配，这里点名提醒
			a.log.Warn("demo mode is enabled in production: anonymous GET /api/v1/system/status exposes the demo account credentials; confirm this is intentional")
		}
		api.Use(middleware.DemoMode(demoReg))
	}
	// JSON 写接口统一封顶请求体（tus 上传路径豁免，multipart 由各 handler 按上传限制自校验）；
	// 单个巨型字符串字段也能把内存吃满，不能只靠 handler 自觉。
	api.Use(middleware.NoStore(), middleware.ParseToken(svc), openapi.CallAudit(), middleware.MaxBody(apiBodyLimit, "/files/upload"), openapi.Authenticate(openapi.Options{
		Store: openapi.GormStore{DB: db}, Cache: ch, Log: a.log,
		Limiter: middleware.NewLimiter(ch, a.log, "openapi-sign", cfg.RateLimit.Rule("openapi_sign").Limit, cfg.RateLimit.Rule("openapi_sign").Window),
	}), middleware.Tenant(resolver), middleware.RuntimeTenant(), mcp.EnforceDispatchIdentity())
	a.commonRoutes(e, api, []*healthProbe{dbHealthProbe(db), cacheHealthProbe(ch), storageHealthProbe(cfg)})

	nf := notify.New(cfg, ch, a.log)
	a.addCloser(nf.Close)
	h := &auth.Handler{Svc: svc, Cfg: cfg, ForgotEnabled: nf.MailConfigured,
		WA: &auth.WebAuthnStore{
			DB: db, Svc: svc, Log: a.log.Named("webauthn"),
			Enabled: func(ctx context.Context) bool { return auth.PasskeyEnabled(ctx, cfg.Auth.PasskeyEnabled) },
		}}
	rl := func(rule string, key middleware.KeyFunc) gin.HandlerFunc {
		return middleware.RateLimitRule(ch, a.log, cfg.RateLimit, rule, key)
	}
	api.POST("/auth/login", rl("login", middleware.ByIPAndPath()), h.Login)
	// Passkey（WebAuthn）：登录两段走 login 限流口径；凭据管理需登录，按 IP 限流。
	api.POST("/auth/webauthn/login/begin", rl("login", middleware.ByIPAndPath()), h.WA.LoginBegin)
	api.POST("/auth/webauthn/login/finish", rl("login", middleware.ByIPAndPath()), h.WA.LoginFinish)
	api.POST("/auth/webauthn/register/begin", middleware.RequireLogin(), rl("captcha", middleware.ByIPAndPath()), h.WA.RegisterBegin)
	api.POST("/auth/webauthn/register/finish", middleware.RequireLogin(), rl("captcha", middleware.ByIPAndPath()), h.WA.RegisterFinish)
	api.GET("/auth/webauthn/credentials", middleware.RequireLogin(), rl("captcha", middleware.ByIPAndPath()), h.WA.List)
	api.DELETE("/auth/webauthn/credentials/:id", middleware.RequireLogin(), rl("captcha", middleware.ByIPAndPath()), h.WA.Delete)
	api.GET("/auth/captcha", rl("captcha", middleware.ByIPAndPath()), h.Captcha)
	api.GET("/auth/captcha/:key/audio", rl("captcha", middleware.ByIPAndPath()), h.CaptchaAudio)
	api.GET("/auth/slider", rl("captcha", middleware.ByIPAndPath()), h.SliderCaptcha)
	api.POST("/auth/slider/verify", rl("captcha", middleware.ByIPAndPath()), h.SliderVerify)
	api.GET("/auth/click", rl("captcha", middleware.ByIPAndPath()), h.ClickCaptcha)
	api.POST("/auth/click/verify", rl("captcha", middleware.ByIPAndPath()), h.ClickVerify)
	api.POST("/auth/refresh", rl("refresh", middleware.ByIPAndPath()), h.Refresh)
	// methods 暴露登录方式/第三方 provider/注册与验证码开关：与 captcha 同级限流，否则可被无限速枚举
	api.GET("/auth/methods", rl("captcha", middleware.ByIPAndPath()), h.Methods)
	api.POST("/auth/logout", middleware.RequireLogin(), h.Logout)
	api.GET("/auth/me", middleware.RequireLogin(), h.Me)

	deps := &Deps{
		Config: cfg, DB: db, Cache: ch, Bus: bus, Auth: svc, Log: a.log, Notify: nf,
		demoAllow: demoReg,
		Public:    api,
		Admin:     api.Group(contractAdminPrefix, middleware.RequireSuper(), middleware.SkipTenant()),
		Root:      e,
		APIDoc:    apidoc.New(e, apidoc.Options{Disabled: cfg.DisabledModules}),
	}
	api.GET("/mcp/tools", Perm("mcp:list"), func(c *gin.Context) {
		response.OK(c, gin.H{"tools": deps.APIDoc.Tools()})
	})
	confirmRule := cfg.RateLimit.Rule("mcp_confirm")
	mcpServer := mcp.New(e, deps.APIDoc).WithConfirmation(ch, svc, a.log).WithConfirmLimit(confirmRule.Limit, confirmRule.Window)
	deps.MCP = mcpServer
	a.addCloser(mcpServer.Close)
	// /mcp 按用户限流（ratelimit.mcp）；Perm 在前，限流时才有登录用户可用。
	mcpLimit := rl("mcp", middleware.ByUser())
	api.POST("/mcp", Perm("mcp:list"), mcpLimit, mcpServer.Handle)
	api.GET("/mcp", Perm("mcp:list"), mcpLimit, mcpServer.Handle)
	api.DELETE("/mcp", Perm("mcp:list"), mcpLimit, mcpServer.Handle)
	api.GET("/mcp/confirmations/:id", Perm("mcp:list"), mcpServer.Confirmation)
	// 确认接口：按 IP 限流之外，Approve 内部还按「用户+确认 ID」统计密码失败次数（ratelimit.mcp_confirm），超限作废该确认。
	api.POST("/mcp/confirmations/:id/approve", Perm("mcp:list"),
		rl("login", middleware.ByIPAndPath()), mcpServer.Approve)
	deps.APIDoc.Describe(coreAPIDocs()...)
	deps.OnClose = a.addCloser
	protected := api.Group("", middleware.RequireLogin())
	// WS 入场票：浏览器 WebSocket 设不了 Authorization 头，而访问令牌不该出现在握手 URL 里，
	// 所以先用带令牌的正常请求换一张 15 秒、用后即废的票。
	protected.POST("/ws/ticket", func(c *gin.Context) {
		ticket, ttl, err := svc.IssueWSTicket(c.Request.Context(), auth.ClaimsFrom(c))
		if err != nil {
			response.Fail(c, err)
			return
		}
		response.OK(c, gin.H{"ticket": ticket, "ttl": ttl})
	})
	// 按租户限流（ratelimit.tenant_api，limit=0 即关闭）：单个租户打满接口时不再拖累其它租户。
	protected.Use(middleware.RateLimitRule(ch, a.log, cfg.RateLimit, "tenant_api", middleware.ByTenant()))
	mods, err := a.activeModules()
	if err != nil {
		return nil, err
	}
	deps.Modules = mods
	// 路由冲突聚合报错：gin 对重复 method+path 是当场 panic 的，逐模块 recover 后收集，
	// 全部模块注册完一次性列出所有冲突（模块名 + 冲突详情），而不是第一个就把后面的全部掩盖。
	var routeConflicts []string
	for _, m := range mods {
		m := m
		func() {
			defer func() {
				if r := recover(); r != nil {
					s := fmt.Sprint(r)
					if strings.Contains(s, "handlers are already registered") {
						routeConflicts = append(routeConflicts, fmt.Sprintf("模块 %q: %s", m.Name(), s))
						return
					}
					panic(r) // 非路由冲突的 panic 不是重复注册问题，原样抛出
				}
			}()
			deps.APIDoc.Track(m.Name(), m, func() { m.Register(protected, deps) })
		}()
	}
	if len(routeConflicts) > 0 {
		return nil, fmt.Errorf("路由注册冲突：多个模块注册了相同的 method+path，共 %d 处（替代内置模块前先在 disabled_modules 停用原模块，见二次开发指南 3.1 节）:\n  %s",
			len(routeConflicts), strings.Join(routeConflicts, "\n  "))
	}

	serve := staticHandlerWith(a.static, func(c *gin.Context) (SiteInfo, bool) {
		src := siteSource.Load()
		if src == nil {
			return SiteInfo{}, false
		}
		id, ok := resolver(c) // 根路径不经过 /api/v1 的租户中间件，这里按同一解析链取租户
		if !ok {
			id = tenant.DefaultID
		}
		ctx := tenant.With(c.Request.Context(), id)
		ctx = i18n.WithRuntimeTenant(ctx, strconv.FormatInt(int64(id), 10))
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		info, err := (*src)(ctx)
		return info, err == nil
	})
	e.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if p != "/api" && !strings.HasPrefix(p, "/api/") && p != AdminPrefix && !strings.HasPrefix(p, AdminPrefix+"/") {
			if fn := siteLanguageDispatch.Load(); fn != nil && (*fn)(c) {
				return
			}
		}
		if serve(c) {
			return
		}
		if p == "/api" || strings.HasPrefix(p, "/api/") {
			response.Fail(c, response.NotFound("error.not_found"))
			return
		}
		if redirectLegacyAdmin(c) {
			return
		}
		// 后台只占 /admin：其余页面路径先交给官网渲染 404，官网未启用时根路径回后台。
		if h := siteNotFound.Load(); h != nil && isPageRequest(c) && (*h)(c) {
			return
		}
		if p == "/" {
			c.Redirect(http.StatusFound, AdminPrefix+"/")
			return
		}
		response.Fail(c, response.NotFound("error.not_found"))
	})
	return e, nil
}

// legacyAdminPaths 是后台收敛到 AdminPrefix 之前的入口路径；旧书签与第三方回调 301 到新地址。
// 这些是收敛前后台客户端路由的顶层段；旧书签与服务端历史链接统一 301 到 /admin 下。
var legacyAdminPaths = []string{
	"/login", "/setup", "/sso", "/mcp", "/403",
	"/dashboard", "/system", "/content", "/monitor", "/tenant",
	"/portal", "/jobs", "/message", "/profile", "/about",
}

// isPageRequest 只处理浏览器页面导航，API/资源请求不走官网 404。
func isPageRequest(c *gin.Context) bool {
	m := c.Request.Method
	if m != http.MethodGet && m != http.MethodHead {
		return false
	}
	return c.Request.URL.Path != "" && !strings.HasPrefix(c.Request.URL.Path, "/api")
}

// redirectLegacyAdmin 把旧后台入口跳到 /admin 前缀下（保留查询串），返回是否已处理。
func redirectLegacyAdmin(c *gin.Context) bool {
	m := c.Request.Method
	if m != http.MethodGet && m != http.MethodHead {
		return false
	}
	p := c.Request.URL.Path
	for _, prefix := range legacyAdminPaths {
		if p == prefix || strings.HasPrefix(p, prefix+"/") {
			target := AdminPrefix + p
			if q := c.Request.URL.RawQuery; q != "" {
				target += "?" + q
			}
			c.Redirect(http.StatusMovedPermanently, target)
			return true
		}
	}
	return false
}
