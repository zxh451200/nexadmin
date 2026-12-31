# NexAdmin

以源码交付的后台管理框架：后端 Gin + GORM，前端 React + shadcn/ui，生产构建通过 `-tags embedweb` 打成单一二进制。框架区与用户区分目录，业务项目用 `nexadmin new` 派生，之后可用 `nexadmin upgrade` 跟随框架升级。

![NexAdmin 工作台预览（浅色）](docs/assets/dashboard-light.jpg)

> **先说边界**：这是框架母版，不是可以直接改业务代码的成品项目。业务开发请从派生项目开始。

## 能力一览

以下按当前源码口径整理；验收边界与未验证项见 [功能与权限清单](docs/features.md)。

### 工程与交付

- Gin + GORM、React + shadcn/ui；`embedweb` 内嵌前端产物，交付一个二进制。
- 框架区 / 用户区分目录，所有权以 `.nexadmin.manifest.json` 为准；支持 `nexadmin upgrade`。
- 内置 zh-CN / en-US，可扩展语言；PWA 与移动端适配。
- 独立工作流内核 `flowlite/`，零框架依赖，可单独发布。

### 租户、权限与安全

- 单租户开箱即用；需要多租户时安装免费 `tenant` 插件，即获得共享库 + `tenant_id` 隔离、用户数 / 角色数 / 存储额度与到期强制、套餐与租户自助资料。
- RBAC、五档数据范围（`all` / `deptAndChild` / `dept` / `self` / `custom`）；非超管分配角色执行三道校验。
- 登录支持账号密码（失败验证码与锁定）、短信、企业微信 / 钉钉 / 飞书 / Google / GitHub / 通用 OIDC；OIDC Provider 由可选免费插件 `sso` 提供。

### 开放平台与集成

- PAT、应用签名调用、事件目录、Webhook、MCP 工具目录与运行时 OpenAPI 文档。
- 站内 / 邮件 / 短信 / 群机器人通知；AI 网关提供自然语言筛选、翻译等能力。
- 本地或 S3 兼容存储、tus 断点续传、异步导出中心、数据库备份页面（`backup` 插件）与命令行恢复。

### 运维与扩展

- MySQL / MariaDB / PostgreSQL 三套迁移；memory 或 Redis / Valkey 缓存。
- 服务 / 缓存 / 接口 / 健康检查 / 前端错误上报（`monitor` 插件），`/metrics` 输出 Prometheus 文本。
- 源码插件体系（离线签名授权与吊销清单）；CLI：`new` / `add module` / `plugin` / `i18n` / `upgrade` / `release`（`check`、`pack`）。

## 快速开始

完整步骤见 [中文 Quickstart](docs/quickstart.md) · [English Quickstart](docs/en/quickstart.md)。

前置：Go 1.27.3+、Node 22 与 npm、一个空的 MySQL / MariaDB / PostgreSQL 数据库。以下命令在框架母版根目录执行，目标目录须不存在或为空：

> `go.mod` 声明 `go 1.26.0`，但构建与发布机要求 Go ≥ 1.27.3（含标准库安全修复）。

```bash
go run ./cmd/nexadmin new myapp --out ../myapp --module example.com/myapp
cd ../myapp
sh scripts/build.sh
./bin/nexadmin-server start
```

打开 `http://localhost:8080/admin/setup`，按六步向导初始化并创建超管，然后到 `/admin/login` 登录。状态与停止：`./bin/nexadmin-server status` / `./bin/nexadmin-server stop`。Windows 原生命令见 Quickstart（`scripts\build.bat`、`bin\nexadmin-server.exe start`）。

开发前先执行 `./bin/nexadmin-server stop`，再另开两个终端：

```bash
go run ./cmd/server                        # 后端
npm --prefix web run dev                   # 前端（默认连真后端）
```

打开 `http://localhost:5173/admin/`。默认 `.env.development` 为 `VITE_MOCK=false` 直连真实后端与数据库；纯前端页面开发可用 `npm --prefix web run dev:mock` 开启假数据，生产构建强制关闭 mock。`nexadmin new` 默认不带插件，插件按需安装；模板项目中已有插件时可用 `--plugins` 点名或 `--with-plugins` 携带。

也可以不手动分两个终端，直接一键构建并启动前后端（8080 + 5173，`Ctrl-C` 一起停）：

```bash
sh scripts/start-dev.sh            # Linux / macOS；macOS 也可双击 scripts/start-dev.command
scripts\start-dev.bat              # Windows
```

提交前可在项目根目录运行完整本地门禁（与 CI 对齐）：`sh scripts/check.sh`（Windows 用 `scripts\check.bat`）。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/quickstart.md](docs/quickstart.md) · [English](docs/en/quickstart.md) | 派生 → 构建 → 初始化 → 登录 → 真实 API → 插件 |
| [docs/features.md](docs/features.md) | 功能与权限清单：模块、认证、开放平台、权限码、验收边界 |
| [docs/后台功能总览.md](docs/后台功能总览.md) | 后台页面怎么用，租户 / 角色 / 数据范围的概念 |
| [docs/features-permissions.md](docs/features-permissions.md) | 权限码与接口对照、403 排查 |
| [docs/部署与运维指南.md](docs/部署与运维指南.md) | 构建、部署、初始化、迁移、备份恢复、监控与安全清单 |
| [docs/配置参考.md](docs/配置参考.md) | `config/default.yaml` 全部配置键与环境变量写法 |
| [docs/二次开发指南.md](docs/二次开发指南.md) | 所有权分区、定制路径与升级流程 |
| [docs/plugin-development.md](docs/plugin-development.md) | 插件开发 |

English docs: [Quickstart](docs/en/quickstart.md) · [Features](docs/en/features.md) · [Deploy](docs/en/deploy.md) · [Dev guide](docs/en/dev-guide.md)

## 目录说明

| 路径 | 所有权 | 说明 |
| --- | --- | --- |
| `cmd/server` `cmd/nexadmin` | 框架区 | 服务入口 / 命令行工具 |
| `core/` `modules/` `pkg/` | 框架区 | 框架核心 / 内置模块 / 能力件 |
| `web/src/framework/` | 框架区 | 前端布局、路由壳、请求封装、内置模块页面 |
| `migrations/framework/` `config/default.yaml` | 框架区 | 框架迁移 / 默认配置 |
| `deploy/` `scripts/` `docs/` | 框架区 | 部署样例与脚本 / 构建脚本 / 文档 |
| `flowlite/` | 独立 module | 工作流内核，零框架依赖，可单独发布 |
| `internal/` `web/src/pages/` `migrations/business/` | 用户区 | 业务模块 / 业务页面 / 业务迁移 |
| `config/config.yaml` `config/locales/` | 用户区 | 只写要改的配置项 / 业务翻译 |
| `plugins/` `data/` `logs/` | 用户区 | 已安装插件 / 运行时数据 / 日志 |

所有权的权威来源是 `.nexadmin.manifest.json`。

## 许可与支持

- 源码许可见 [LICENSE](LICENSE)（MIT）；插件按各自清单与授权文件交付，框架母版源码默认不附带可选插件。
- `nexadmin new` 默认不带插件；可先在模板项目中安装插件，派生时用 `--plugins` 点名或 `--with-plugins` 携带。免费 / 专业清单见 [插件与授权](docs/features-plugins.md)。
- 许可与交付状态以随包提供的 LICENSE、插件清单与授权信息为准；本文不承诺未发布的价格、退款或分成条款。
- 反馈问题请附版本、复现步骤与脱敏日志；支持渠道以取得源码的发行渠道公布信息为准。
