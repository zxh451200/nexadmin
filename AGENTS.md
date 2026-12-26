# AGENTS.md — NexAdmin 框架母版仓库

> 本文件写给在本仓库（框架母版）里工作的开发者和 AI agent。
> **如果你的目标是做业务二次开发：不要在本仓库里写业务代码。** 先运行
> `go run ./cmd/nexadmin new myapp --out ../myapp --module example.com/myapp`
> 派生一个项目，然后在派生项目里按其根目录的 AGENTS.md 工作。派生项目的目录所有权、升级流程见 `docs/二次开发指南.md`。

## 1. 本仓库是什么

NexAdmin 框架母版：后端 Gin + GORM、前端 React + shadcn/ui，生产构建为单一二进制。目录分两层：

- **框架区**：`core/`（框架内核）、`modules/`（内置业务模块）、`pkg/`、`cmd/`（server 与 nexadmin CLI）、`web/src/framework/`、`migrations/framework/`、`docs/`、`deploy/`、`scripts/`。
- **插件**：`plugins/`（源码插件，随框架编译；规范见 `docs/plugin-development.md`）。
- **独立 module**：`flowlite/`（工作流内核，Apache-2.0，零框架依赖，可单独发布；根 `go.mod` 用 `replace` 指向本地目录）。

## 2. 在本仓库工作的规则

1. 改框架代码前先读 `docs/二次开发指南.md` 的第 3 节——很多"框架缺能力"的需求其实已有扩展点（事件、job、限流、数据范围、覆盖页面、替代模块）。
2. 新能力优先做成扩展点而不是硬编码：能通过 `core.Deps`、Option、注册接口暴露的，不要让调用方改核心文件。
3. **迁移只增不改**：`migrations/framework/` 已执行的 SQL 永不修改，结构变更写新编号文件（mysql/mariadb/postgres 三份同步）。
4. 内置表前缀 `sys_`，插件表 `plg_<id>_`，业务表 `biz_`；权限码 `模块:动作`。
5. 文案一律走 i18n：前端文案写在页面自己目录下的 `locales/{zh-CN,en-US}.json`（框架公共包在 `web/src/framework/locales/`；`web/src/locales/` 是派生项目放业务页面文案的用户区，母版里没有这个目录），两种语言同步；后端错误 key 写 `core/i18n/locales/<lang>.yaml`（项目自定义覆盖才写 `config/locales/<lang>.yaml`）。进 HTTP 响应的文案必须用 key，校验详情作为参数时用 `i18n.NewDetail(key, args...)` 传 error 本身（不要传 `err.Error()`）；CLI/日志中文允许保留。`go run ./scripts/contract_check` 的 F 类会拦截响应里的中文字面量。
6. 前端只用语义 token 与 framework 组件（DataTable/FormLayout/ResponsiveDialog 等），移动优先，逻辑方向类（ms-/me-/ps-/pe-）。弹窗统一走 `ResponsiveDialog`：实体新建/编辑/配置表单一律 `side="right"` 且字段用 `FormGrid` 单列纵向（默认 `cols={1}`，不要显式写 2/3 或裸 `grid-cols-2`）；确认框、只读详情、选择器、登录/账号安全短流程保持默认居中。手机端两种形态都走底部抽屉。
7. `plugins/website`（官网）与 `plugins/` 其他插件同样受以上约束；官网文档区渲染 `docs/*.md`（含 `docs/en/` 译文），改文档重新构建即更新。
8. 临时验证代码写到仓库外（如 `D:\tmp`），不要在仓库根建 `scratch_*` 包：Go 把仓库里每个目录都当包编译，一条在途的 scratch 会让所有会话的 `go build ./...` / `go test ./...` 一起红（2026-10-31 实见过 `scratch_ticketcheck/`）。

## 3. 完成标准

每次改动后：

```
go build ./... && go vet ./...
go test ./...
cd flowlite && go build ./... && go vet ./...
gofmt -l core modules plugins pkg cmd internal flowlite   # 应无输出
go run ./cmd/nexadmin i18n check --strict
go run ./scripts/contract_check
golangci-lint run ./... && (cd flowlite && golangci-lint run ./...)   # 配置 .golangci.yml
cd web && npm run typecheck && npm run lint
```

涉及迁移时补跑 `nexadmin-server migrate --dry-run`；涉及官网时截图验证浅色/深色两套主题。

构建与发布机统一 Go ≥ 1.27.3（标准库 GO-2026-6809）：`security.yml` / `ci.yml` / `derive.yml` / `deploy/Dockerfile` 已钉死，新增构建路径按同一版本对齐。

**测试与门禁策略（2026-12-24 起更新）**：重型 `TestIT*`、契约 golden、web e2e/playwright 不恢复，
但核心契约测试（语言清单启停与保留前缀、占位符校验、插件渲染与认证纯逻辑）保留并纳入 CI 的
`go test ./...` 步骤。新增核心规则/契约代码时同步补聚焦的纯单测（不引入新测试框架依赖）；
文案门禁在 CI 跑 `go run ./cmd/nexadmin i18n check --strict`（缺失 key、占位符不一致、`_untranslated` 残留、解析警告即红）。
拖拽几何、迁移、登录链路这类物理/真库/整链行为仍需手工真机实测，并在提交说明里写清验证方式。

## 4. 常用命令

| 命令 | 用途 |
| --- | --- |
| `go run ./cmd/server` | 前台起后端（dev） |
| `go run ./cmd/nexadmin new/add module/upgrade/...` | 派生项目与脚手架 |
| `go run ./cmd/nexadmin plugin list/install/pack/lint` | 插件管理 |
| `sh scripts/build.sh` | 生产构建（嵌入前端） |
| `sh scripts/start-dev.sh` | 一键构建并启动前后端（8080 + 5173） |
| `sh scripts/check.sh` | 本地完整门禁（与 CI 对齐；`--skip-lint` 跳过 golangci-lint） |
| `bin/nexadmin-server start/stop/status` | 后台启停 |

## 5. 文档索引

`docs/二次开发指南.md`（二开总纲）、`docs/quickstart.md`（15 分钟上手）、`docs/plugin-development.md`（插件开发）、`docs/配置参考.md`、`docs/部署与运维指南.md`、`docs/features.md`、`core/README.md`（框架内核能力地图）。
