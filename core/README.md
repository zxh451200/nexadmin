# core/ 框架内核能力地图

`core/` 是框架内核：所有子包对模块和插件公开（`plugins/` 与业务模块只允许依赖 `core/` 与 `pkg/`）。
按能力查表：包名 → 职责 → 典型用法 → 代表文件。改动某个包前先看它"代表文件"的包注释。

## Web 与装配

| 包 | 职责 | 典型用法 | 代表文件 |
| --- | --- | --- | --- |
| `core`（根） | Module 接口、App 装配、Deps、RegisterBuiltin、LoadConfig、Perm 权限登记 | `func init() { core.RegisterBuiltin(m) }`；`func (m) Register(r *gin.RouterGroup, d *core.Deps)` | `app.go`、`operlog.go` |
| `router`（根，router.go） | 引擎装配：中间件链、模块挂载、路由冲突聚合报错、静态资源、NoRoute | 一般不直接用；`core.New(...)` 内部调用 | `router.go` |
| `config` | 配置分层加载（default.yaml → config.yaml → NEXADMIN_* env）与启动校验 | `core.LoadConfig("config/default.yaml", "config/config.yaml")` | `config/config.go` |
| `setup` | 初始化向导、非交互 `init --config`、Seed/StartupSeeder 钩子、IsInitialized | 模块实现 `setup.Seeder` 参与出厂数据 | `setup/`、`app.go` collect |
| `ctl` | 运维子命令：start/stop/restart/status、backup/restore-bundle、reinit | `nexadmin-server start`（见部署指南 §4） | `ctl/` |
| `static`（static.go） | 前端产物托管（embedweb 时 web/dist；hash 资源 immutable 缓存） | `core.WithStatic(web.Dist())` | `static.go` |

### Deps 最小使用面（二开者只需先掌握这一层）

模块/插件入口 `Register(r *gin.RouterGroup, d *core.Deps)` 收到的 `Deps` 字段很多，日常二开按两组理解即可，不必全部使用：

| 分组 | 字段 | 使用建议 |
| --- | --- | --- |
| 日常必用 | `DB` `Config` `Log` `Auth` `Notify` `OnClose` | `DB` 配合带 `TenantModel` 的模型自动租户隔离；后台 goroutine 用 `OnClose` 注册退出清理 |
| 路由分组 | `r`（参数）/ `Public` / `Admin` | 普通业务路由直接用参数 `r`（已挂 `/api/v1` 与权限/租户中间件）；公开入口用 `Public` 并自行加限流 |
| 高级扩展（按需） | `Cache` `Bus` `Modules` `APIDoc` `MCP` `Root` `RootGroup` | 跨实例广播用 `Bus`（nil 安全）；根路径页面用 `RootGroup`（不要用 `Root` 绕过授权闸门；热挂载时 `RootGroup` 可能为 nil，需判空跳过并提示重启） |
| 插件专用注入 | `PluginActive` `PluginRuntime` | 插件后台任务注册走 `PluginRuntime`；非 HTTP 扩展执行前检查 `PluginActive != nil && !PluginActive()` |

## 数据与租户

| 包 | 职责 | 典型用法 | 代表文件 |
| --- | --- | --- | --- |
| `database` | GORM 引擎创建（mysql/mariadb/postgres）、连接池、isolation（租户独立库路由） | 由框架调用；业务代码只拿 `d.DB` | `database/` |
| `tenant` | 租户解析链（header/域名/登录态）、`WithTenant` context、默认租户 | 查询已由 `TenantModel` 自动带租户；特殊场景 `tenant.With(ctx, id)` | `tenant/` |
| `datascope` | 数据范围裁剪（all/deptAndChild/dept/self/custom） | 参考 `modules/notice/scope.go` | `datascope/` |
| `region` | 省市区数据：随包内置大陆三级树 + 港澳台补全（go:embed，生效 34 个省级）+ 街道/乡镇增强层（Tree(4)，不进存储契约），运行时可切换成同步下来的快照 | `GET /regions/tree`；同步接口见 `modules/region` | `region/` |
| `secret` | 静态加密（AES-256-GCM，主密钥 `data/secret.key` / `NEXADMIN_SECRET_KEY`） | 存第三方密钥等敏感值 | `secret/secret.go` |

## 认证与安全

| 包 | 职责 | 典型用法 | 代表文件 |
| --- | --- | --- | --- |
| `auth` | 登录/JWT 双 token、权限码登记与校验、Provider 接口、Claims | `core.Perm("article:list")`；`auth.RegisterPerm`；实现 `auth.Provider` 接入自定义登录 | `auth/` |
| `middleware` | 限流（固定窗口）、RequireLogin、租户中间件等 gin 中间件 | `middleware.RateLimitRule(d.Cache, d.Log, d.Config.RateLimit, "scope", middleware.ByUser())` | `middleware/` |
| `roleassign` | 角色分配三道校验（可分配/权限不越权/数据范围不更宽） | 参考 `modules/system/user/roleguard.go` | `roleassign/` |
| `mcp` | MCP 工具入口（JSON-RPC，只读直调、写走确认流程） | 只读工具自动发现；见功能清单 MCP 节 | `mcp/` |
| `cluster` | 多实例广播总线（redis Pub/Sub）与 node_id 租约 | 租户修改失效广播、job 去重 | `cluster/` |
| `ws` | WebSocket 入口（`/ws`，浏览器先用 `POST /api/v1/ws/ticket` 换一次性入场票，访问令牌不进握手 URL；主题归属由各模块登记的 TopicGuard 判定） | 前端实时通道 | `ws/` |

## 业务支撑

| 包 | 职责 | 典型用法 | 代表文件 |
| --- | --- | --- | --- |
| `event` | 进程内事件总线（user.created 等目录见功能清单） | `event.Subscribe(event.SubscriberFunc(func(e event.Event){...}))`，写在模块 Register 里 | `event/` |
| `job` | 异步任务（导出中心等）：注册 handler、提交、进度 | `job.Register("x.y", h)`；`job.Default().Submit(ctx, ...)` | `job/` |
| `notify` | 统一通知（站内/邮件/短信/机器人），nil 安全 | `d.Notify.Send(...)`（`d.Notify` 可能为 nil） | `notify/` |
| `storage` | 本地 / S3 存储、tus 断点续传 | 文件模块已封装；直接用较少 | `storage/` |
| `i18n` | 后端文案（`core/i18n/locales/*.yaml`；项目自己的覆盖才写 `config/locales/*.yaml`。key 缺失原样返回） | `response.BadRequest("biz.key")` 的 key 写在这里 | `i18n/` |
| `response` | 统一响应体 `OK/Page/Fail` 与业务错误 | `response.OK(c, data)`、`response.BadRequest("biz.title_empty")` | `response/` |
| `seed` | 出厂数据：按业务键"不存在才插入"，升级不覆盖 | 模块实现 `setup.Seeder`，写菜单/字典/参数种子 | `seed/seed.go` |
| `ai` | OpenAI 兼容网关：filter/translate/write + 租户配额 | `POST /ai/*`（前端入口在公告表单） | `ai/` |

## 观测与工具

| 包 | 职责 | 典型用法 | 代表文件 |
| --- | --- | --- | --- |
| `metrics` | Prometheus 指标（`/metrics`，token/回环保护） | `metrics.enabled` / `metrics.token` 配置 | `metrics/` |
| `apidoc` | 运行时接口文档（OpenAPI 3.0.3 + 路由清单），自动跟踪模块路由 | `GET /openapi.json` | `apidoc/` |
| `migrate` | 迁移运行器（checksum、锁、引擎感知 SQL 分词、显式基线采纳与 mark-applied；不按表存在推断） | `nexadmin-server migrate`；存量对齐用 `AdoptBaseline` 或 `--mark-applied` | `migrate/` |
| `openapi` | 开放平台：PAT、应用签名、Webhook、事件 | 见功能清单 §3 | `openapi/` |
| `plugin` | 插件管理器：安装/卸载/授权闸门/热挂载/市场下载、Starter 就绪与持久恢复事务 | `nexadmin plugin ...`；恢复用 `nexadmin-server recover-plugin-change --status/--rollback/--accept-current` | `plugin/` |
| `cache` | 缓存抽象（memory / redis）+ GetDel/Incr/Lease 原子原语 | `d.Cache` | `cache/` |
| `testkit` `testdata` | 测试辅助（构造 App/固件）；当前仓库无自动化用例引用 | `testkit/` |
| `health`（health.go） | `/healthz` 与健康详情（db/cache/storage/migrations/plugins/disk） | `GET /healthz`、`GET /monitor/health` | `health.go`、`health_probes.go` |

Starter 完成前，插件路由已注册但由就绪闸门返回 HTTP 503 与 `Retry-After: 1`，`/plugins/active` 与菜单不可用；`Start` 错误或 panic 会关闭本轮就绪并置 `needRestart=true`。菜单按已注册插件的运行时可用性过滤，未注册 ID 保持既有菜单数据兼容行为。市场源码变更与二进制替换使用持久恢复事务；未解决事务或最近完成记录的二进制 SHA 不匹配会阻止启动和新变更，启动时还会核对当前运行程序与事务 canonical exe 路径一致。停服后用 `nexadmin-server recover-plugin-change --status` 查看，再选择 `--rollback --yes` 或 `--accept-current --yes`；两种恢复写操作与安装、卸载、重建共用项目锁，选择规则见《部署与运维指南》。

## 常见"我想…"速查

| 我想… | 去哪 |
| --- | --- |
| 给接口加权限 | `core.Perm("module:action")`（auth 包登记） |
| 写操作日志 | `d.OperLogMiddleware(module, action)` 挂到路由（core/operlog.go，无需关心注册时序） |
| 发通知 | `d.Notify`（站内/邮件/短信/机器人） |
| 加异步任务 | `job.Register` + `job.Default().Submit` |
| 订阅事件 | `event.Subscribe(...)` |
| 按部门裁剪数据 | `nexadmin/core/datascope` |
| 限制某接口频率 | `middleware.RateLimitRule(...)` |
| 加一个后台菜单/字典 | 模块实现 `setup.Seeder`（业务键幂等） |
| 定制租户解析/登录提供者 | `internal/boot/boot.go` 返回 Option（WithTenantResolver / WithAuth） |
