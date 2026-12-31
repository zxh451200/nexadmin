---
title: NexAdmin 插件开发指南
summary: 从 edition 与骨架开始，完成真库验收、打包安装、审核授权与安全排障。
---

# NexAdmin 插件开发指南

读完本文，你可以从零完成一个 NexAdmin 插件，经过真实接口与数据库验证后打包安装，并提交审核、授权与安全排障。

## 最短开发路径

1. 选择 edition：免费插件用 `free`，收费插件用 `pro`。
2. 生成骨架：在派生项目中运行 `plugin create`，或按 cron 示例准备源码包。
3. 编写前后端：登记模块、路由、权限、三库迁移与前端页面。
4. 真实验收：连接真实后端和数据库，验证接口、迁移、菜单、启停与数据隔离。
5. 打包安装：先 `plugin lint`，再在干净派生项目安装、构建与运行。
6. 审核授权：提交功能与验证说明；pro 插件由平台签发 license。
7. 安全排障：检查生命周期、完整性校验、授权、SSRF 与多节点重复执行。

插件是**源码包，不是二进制**：安装会把源码放入约定目录，然后重新编译。Go 不支持运行期热加载代码。
一个插件包含后端 Go 包、前端目录和 `plugin.yaml` 清单；安装卸载不改框架代码。插件只能依赖 `core/` 与 `pkg/`，不得修改框架或导入内置模块、其他插件。后端第三方依赖安装后由 `go mod tidy` 解析；插件包不携带 `package.json`，前端第三方依赖（如工作流的 `bpmn-js`、TOTP 的 `qrcode.react`）由宿主 `web/package.json` 统一携带，升级插件/宿主时需保持同步。

基础服务免费，可选通用插件免费，业务增强收费。本文以免费插件 cron 为例。请从发行方插件市场或独立插件源码仓库取得已发布的免费安装包；框架源码交付包和默认 `nexadmin new` 不附带 cron 或付费 cron 示例。适合会写 Go（Gin + GORM）和 React 的开发者。

## 选择 edition

| edition | 授权方式 | 交付结果 |
| --- | --- | --- |
| `edition: free` | 不校验 license | 安装源码、构建并重启后可用 |
| `edition: pro` | 买家导入平台签发的授权文件 | 授权有效且插件就绪后可用 |

母版与官方发行包不自带任何插件源码，34 个可选板块（含免费 `tenant` / `realname` 等）统一在 `config/plugin-market.yaml` 登记，按需安装后编译挂载；`nexadmin new` 默认不带插件，插件需按需安装。免费安装验证见[快速开始](quickstart.md)。

## 生成插件骨架

1. 前置条件：已按[快速开始](quickstart.md)派生开发项目。不要在框架母版中写业务插件。
2. 动作：运行下列命令；目标目录已存在时拒绝覆盖。

```bash
go run ./cmd/nexadmin plugin create <id> --out <目录> [--name <名称>] [--edition free|pro]
```

3. 动作：替换示例 ID、权限码与表前缀。示例中的 `nexadmin/...` 导入路径改为派生项目的实际 Go module。
4. 完成标准：得到下列结构，zip 根目录或唯一一级子目录中能找到 `plugin.yaml`。

```text
cron/                         # 目录名 = 插件 id
├── plugin.yaml               # 必须
├── backend/                  # 安装到 plugins/cron/
│   ├── plugin.go             # init() 注册
│   ├── *.go
│   └── migrations/
│       ├── mysql/001_init.sql
│       ├── mariadb/001_init.sql
│       └── postgres/001_init.sql
└── web/                      # 安装到 web/src/plugins/cron/
    ├── route.tsx
    ├── api.ts
    ├── cron.mock.ts          # 可选，仅无后端演示
    ├── CronPage.tsx
    └── locales/{zh-CN,en-US}.json
```

也可以把 `web/` 复制到 `web/src/plugins/<id>/`，把 `backend/` 复制到 `plugins/<id>/`，并将包根 `plugin.yaml` 复制到 `plugins/<id>/plugin.yaml`。

目录名必须与清单 `id` 完全一致，如 `i18n-editor` 不能写成 `i18neditor`；Go package 名可以不同。在 `plugins/plugins.go` 标记行之间添加 `_ "nexadmin/plugins/<id>"`，安装命令会自动添加。

## 填写 plugin.yaml

1. 前置条件：确定插件 ID、版本、授权模式、表归属与菜单。
2. 动作：按示例填写。名称、版本、edition 只写在清单里，Go 注册不再重复。
3. 完成标准：`plugin lint` 通过；权限、路由和菜单能够对应。

```yaml
id: cron                     # 小写字母/数字/连字符，全局唯一，最长 48
name: 定时任务
version: 1.0.0
description: 定时任务（5 段 cron 调度、立即执行、失败重试、执行日志）
author: NexAdmin
edition: free                # 收费插件改为 pro
requires_nexadmin: ">=0.1.0"
migration_target: platform     # platform（默认）| tenant

menus:                       # 安装/挂载时幂等写入 sys_menu
  - parent: /system          # 目录写 path，按钮写菜单 perm
    type: menu               # dir | menu | button
    title: plugin_cron.menu  # i18n key
    path: /system/cron
    component: plugins/cron/CronPage
    perm: cron:list
    icon: Timer
    sort: 100
  - parent: cron:list
    type: button
    title: plugin_cron.btn.edit
    perm: cron:edit
    sort: 10
```

- 所有权限码必须以 `<id>:` 开头，安装时强制检查。
- 菜单文案使用 i18n key，不写死中文；角色可见性由买家在「角色管理」分配。
- `migration_target` 默认 `platform`。带 `tenant_id` 不会自动把表迁入租户库。
- 只有确认每张表按租户物理分库、查询不依赖控制面 join 时才声明 `migration_target: tenant`。
- 启用 `database.isolation` 时，平台插件表加入 `platform_tables`，tenant 插件表加入 `tables`；清单与配置必须一致。工作流是平台表，五张 `plg_workflow_*` 表均加入 `platform_tables`。更多规则见[配置参考](配置参考.md)。

## 编写后端

### 登记模块与接口

1. 前置条件：已确定 `<id>`、权限码和数据表。
2. 动作：在 `init()` 静态注册插件，在 `Register` 中登记路由。
3. 完成标准：接口位于 `/api/v1/plugins/<id>/...`，每个接口都有 `core.Perm(...)`。

```go
package cron

import (
    "context"
    "github.com/gin-gonic/gin"
    "nexadmin/core"
    "nexadmin/core/plugin"
)

func init() {
    // 名称、版本、edition 来自 plugin.yaml；插件 ID 取 Name()。
    plugin.Register(plugin.Plugin{Module: &module{}})
}

type module struct{}

func (*module) Name() string { return "cron" } // 必须等于 plugin.yaml 的 id

// r 已经是 /api/v1，默认要求登录。
func (m *module) Register(r *gin.RouterGroup, d *core.Deps) {
    g := r.Group("/plugins/cron")
    g.GET("/jobs", core.Perm("cron:list"), listJobs(d))
    g.POST("/jobs", core.Perm("cron:edit"), createJob(d))
}
```

后端约定：

| 项目 | 要求 |
| --- | --- |
| 表名 | `plg_<id>_`，如 `plg_cron_job` |
| 权限 | `<id>:`，如 `cron:list`；后端权威鉴权，通配如 `module:*` 可用于前端辅助判断 |
| 依赖 | 只用 `core/` 和 `pkg/`；不改 core、framework，不导入内置模块或其他插件 |
| 主键 | 雪花 ID（`pkg/idgen`），API 序列化为字符串 |
| 租户数据 | 表带 `tenant_id`，查询必须带当前租户条件 |
| 外部请求 | 防 SSRF：禁止内网与回环地址，设置超时；可参考 cron 的 `ssrf.go` |
| 内置表 | 不直接查别人的表；确需读取时用表名常量并处理表不存在，不得 panic |

`core.Deps` 提供 `DB`、`Cache`、`Auth`、`Log`、`Config`、`Notify`（站内/邮件/短信/机器人，nil 安全）、`Bus`（跨实例广播，nil 安全）、`PluginRuntime`、`OnClose`、`APIDoc`，以及免登录 `Public` 和超管 `Admin` 路由组。

### 添加数据库迁移

1. 前置条件：确认表的 platform / tenant 归属与三种数据库差异。
2. 动作：在 `backend/migrations/<引擎>/` 的 mysql、mariadb、postgres 三份目录放同名 SQL，编号从 `001_init.sql`、`002_xxx.sql` 递增。
3. 约束：**只增不改**。已发布迁移不能修改；变更写新文件。
4. 约束：**只做结构变更，禁止 `INSERT` / `UPDATE` / `DELETE`**。菜单、字典、模板等出厂数据由 Seeder 负责；存量菜单收敛也在 Seeder 中做，参考 `modules/system/menu/reconcile.go`。
5. 完成标准：三方言文件集合一致；运行 `migrate --dry-run` 无 DML 警告；真实库按文件名顺序执行且不重复。

迁移器会记录版本。它按引擎分词，识别单/双引号、MySQL/MariaDB 反引号、转义引号、PostgreSQL dollar quote 与可执行注释；引号、默认表达式、`DO` 块内的分号不会误拆。

注意自增/主键、`TEXT` 默认值、布尔类型与 `ON UPDATE` 差异。`DELIMITER` 和 `CREATE PROCEDURE` / `FUNCTION` / `TRIGGER` / `EVENT` 等存储程序语法会被拒绝；改为普通 SQL 或应用代码。

### 添加后台任务

1. 选择：需要常驻 goroutine、进程内/跨实例事件或异步任务时实现 `plugin.Starter`。只注册任务也需要 `Starter`。
2. 动作：在 `Start` 中快速完成初始化，把常驻工作交给 goroutine，并处理传入的 `ctx`。
3. 注册：只能通过本轮注入的 `d.PluginRuntime` 注册运行期扩展，禁止全局 `event.Subscribe` / `job.Register`。
4. 完成标准：`Start` 不阻塞；就绪后任务可用，运行 ctx 结束时注册被撤销、已开始任务被取消。

```go
func (m *module) Start(ctx context.Context, d *core.Deps) error {
    go scheduler.Run(ctx) // 非阻塞；运行期结束或进程退出时 ctx 取消
    return nil
}
```

插件管理器在每轮 `Starter.Start` 前注入 `d.PluginRuntime`，类型为 `*core/lifecycle.Runtime`。注册方式如下：

| 运行期能力 | 注册方式 |
| --- | --- |
| 进程内事件 | `d.PluginRuntime.Subscribe(...)` |
| 跨实例事件 | `d.PluginRuntime.SubscribeCluster(d.Bus, ...)` |
| 异步任务 | `d.PluginRuntime.RegisterJob(type, handler)` |

框架同步等待 `Start` 返回。完成前路由已登记但被 readiness 闸门拦截，返回 HTTP 503 与 `Retry-After: 1`，`/plugins/active` 与菜单不可用。`Start` 报错或 panic 时关闭本轮 readiness，设置 `needRestart=true`；路由保留但仍被拒绝，修复后必须重启。插件 readiness 不等同于进程级 `/readyz`。

## 编写前端

1. 前置条件：后端路由与权限已确定，前端目录位于 `web/src/plugins/<id>/`。
2. 动作：导出 `routes`，使路由 `path` 与 `plugin.yaml` 菜单 `path` 一致。
3. 动作：补齐中英文词条、页面与 API；mock 可选。
4. 完成标准：路由自动发现，无需修改框架文件；侧栏菜单来自服务端 `sys_menu`。

```tsx
// web/route.tsx
import { lazy } from 'react'
import type { ModuleRoute } from '@/framework/router/types'

export const routes: ModuleRoute[] = [
  {
    path: 'system/cron',
    component: lazy(() => import('./CronPage')),
    perm: 'cron:list',
    menu: { title: 'plugin_cron.menu', icon: 'Timer', order: 100, group: 'system' },
  },
]
```

前端规则：

| 项目 | 要求 |
| --- | --- |
| i18n | 命名空间固定 `plugin_<id>`；`locales/zh-CN.json` 与 `en-US.json` 同步。动态 key 的每个取值都要有文案 |
| 组件 | 只用 `@/framework/components` 与 `@/framework/ui`，如 `DataTable`、`FilterBar`、`ResponsiveDialog`、`FormLayout`、`PageHeader`；不直接用 `ui/table`、`ui/dialog`、`ui/sheet`、`ui/drawer` |
| 颜色 | 只用语义 token，如 `bg-card`、`text-muted-foreground`、`border-border`；禁止 `#fff`、`bg-blue-500` |
| 布局 | 移动优先，方向用 `ms-`、`me-`、`ps-`、`pe-`、`start-`、`end-`，不用 `ml-`、`pl-`；手机触控目标至少 40px |
| 表单与按钮 | 枚举、字典、外键、布尔、时间优先用 Select；图标按钮带 `aria-label` 或 `title` |
| 权限 | 按钮按权限码显示；前端只辅助 UI，后端仍用 `core.Perm` 权威鉴权 |

ESLint 的“直接引用原语”规则目前覆盖 `src/pages/**` 与内置模块页面，不覆盖 `src/plugins/**`，因此插件不会出现该警告，审核须人工检查；颜色规则会对 `src/**` 警告。

路由贡献按 `framework` < `plugin` < `pages` 合并，只有 `pages` 能覆盖其他 owner。插件覆盖框架路由或同 owner 路由重复会构建失败。改写既有路由时，显式声明 `requiresPlugin: '<id>'`，覆盖不会继承插件依赖。
插件启用三态为：`undefined` 尚未加载，暂时过滤；`null` 后端不可用，保留贡献；数组按启用 ID 过滤。`null` 只是前端降级，不是授权；Starter 就绪前 `/plugins/active` 不列出插件。

### 把配置页放进系统设置

1. 选择：页面只是配置分区，不需要独立侧栏入口时使用。
2. 动作：路由声明 `settings`，`component` 指向不带 `PageContainer` / `PageHeader` 的分区组件；清单菜单保持原父节点并设 `hidden: true`。
3. 动作：旧地址用 `<Navigate>` 跳到 `/system/settings?tab=<key>`。不要挂到 `settings:list` 下，否则角色分配补齐祖先时会额外授予该权限。
4. 完成标准：分区可打开，旧地址跳转正确，菜单权限仍由该行提供；同 owner 同 `key` 保留首项并告警。

```tsx
{
  path: 'system/map',
  component: () => <Navigate to="/system/settings?tab=maps" replace />,
  perm: 'maps:config',
  settings: { key: 'maps', group: 'integration', title: 'plugin_maps.menu', order: 100, component: lazy(() => import('./MapSettingsPage').then((m) => ({ default: m.MapSection }))) },
}
```

参考 `plugins/ldap/route.tsx` 与 `plugins/maps/route.tsx`。

### 列表状态与工作台卡片

- 把查询 `isLoading`、`isError`、`isFetching`、`refetch` 分别传给 `DataTable` / `TreeTable` 的 `loading`、`isError`、`retrying`、`onRetry`，以区分首次失败与保留旧数据的刷新失败。
- 已应用筛选传 `hasFilters`，区分空表与零命中；服务端参数用 `hasActiveFilterValues` 判断。关闭分页时传 `total={data.total ?? data.length}`。
- 筛选截断完整列表时不能提交子集排序；用 `sortable.disabled` + `disabledReason` 禁用并说明原因。树表用 `reorderDisabledReason` 并移除排序回调。
- 列表文案拼接用 `t('common.listSeparator')`，不硬编码中文顿号。
- 可选卡片：在 `web/cards.tsx` 导出 `cards: DashboardCard[]`，类型来自 `@/framework/modules/dashboard/types`。`id` 为 `<插件id>-<含义>`，只允许 `[a-z0-9-_.]` 且最长 64；`title` 用插件 i18n key；`perm` 用本插件权限；组件用 `React.lazy` 并自己拉数据，后端接口必须存在。

同 owner 同名卡片保留首项并告警。示例为 cron 的 `cron-overview`。

### mock 与真接口联调

`web/<id>.mock.ts` 可用 `defineMock` / `createCrudMock` 做无后端演示。开发时 `npm run dev` 启用 mock；真实联调启动后端并运行 `VITE_MOCK=false npm run dev`。提交说明必须写明验证的接口、数据库与场景；mock 可省略，真接口联调不能省略。

## 真接口与真库验收

1. 前置条件：源码已放入派生项目，pro 插件已有开发授权；真实数据库和缓存可连接。
2. 动作：运行 `go run ./cmd/nexadmin plugin list` 检查磁盘状态。free 的 `LICENSE` 为 `-`；pro 验签成功才显示 `active`。该命令不证明已编译或挂载。
3. 动作：执行 `migrate --dry-run`，确认三库 SQL、无 DML、表归属与目标库正确；再在真实数据库执行迁移。
4. 动作：构建并启动，由平台超管在「开发与安全 → 插件管理」核对状态、日志、菜单和实际接口；普通租户只分配业务权限。
5. 动作：关闭 mock，验证增删改查、权限拒绝、租户隔离、错误报告与页面状态；同时核对数据库行与文件结果。
6. 动作：验证启停、重启与升级；记录已验证和未验证范围。
7. 完成标准：接口、数据库、菜单与生命周期均符合预期。仓库自 2026-11-08（commit 22ff72c）已移除 Go/前端自动化用例，`scripts/ci` 的 Python 助手用例仍在 CI；至少通过 `go build ./...` 与 `go vet ./...`，不能用构建或单测替代真实验收。

> 插件的迁移、菜单写入与热挂载尚未在真实数据库完整验证。提交时必须写明自己的验证范围与结果。

## 打包与安装

1. 前置条件：真实接口与数据库验收已完成，发布包不含 `node_modules`、`.git`、授权文件或密钥。
2. 动作：打包并校验。

```bash
zip -r cron-1.0.0.zip cron/
go run ./cmd/nexadmin plugin lint cron-1.0.0.zip
```

3. 动作：在干净派生项目中安装、构建并检查。

```bash
go run ./cmd/nexadmin plugin install cron-1.0.0.zip
go run ./cmd/nexadmin plugin lint --layout source cron
go build ./... && go vet ./...
cd web && npx tsc --noEmit && npx eslint src
```

4. 动作：启动后核对 `plugins/plugins.go`、启动日志与 `GET /api/v1/plugins`，再访问真实页面与接口。
5. 完成标准：安装、迁移、构建、挂载、菜单与业务链路全部通过。`plugin list` 只读磁盘清单与离线授权，不能证明空导入、迁移或挂载成功。

![插件从源码到生效：免费插件装完即用，专业插件需导入授权，涉及根路由时要重启](/website-assets/docs/plugin-lifecycle.zh.svg)

把已安装插件重新打包用 `go run ./cmd/nexadmin plugin pack [--out <路径.zip>] <id>`，产出 `plugin.yaml + backend/ + web/` 的 zip；`--out` 必须放在位置参数前。`release pack` 打的是框架包。

安装器拒绝路径穿越压缩包，并限制解压文件数与总大小。CLI 执行 `plugin install` / `plugin remove` 后会自动运行 `go mod tidy` 补齐或清理插件依赖（需网络或本地模块缓存）。安装、卸载、重建通过项目根 `.nexadmin-plugin.lock` 跨进程串行，最多等待两分钟。只有台账记录的市场插件可由市场覆盖或删除；项目内置源码禁止这两项操作。旧手工插件仅 CLI `plugin remove --allow-unmanaged <id>` 可显式移除，后台无绕过。

## 提交审核与授权

### 提交材料与通过标准

提交一页说明：功能、截图、支持数据库、已验证与未验证范围、定价建议。审核不通过会退回并注明原因。

必须满足：

1. 清单完整；ID、权限、表名、接口前缀符合约定；三库迁移只增不改且无 DML。
2. 未修改 `core/`、`web/src/framework/` 或内置模块，未导入内置模块或其他插件。
3. 每个接口有权限校验；租户查询带租户条件；无硬编码密钥、外传用户数据、未防护 SSRF 或无超时请求。
4. 前端 mock 可选，中英文齐全，无硬编码颜色，手机可用，`tsc` / `eslint` 无 error；真接口范围与结果已说明。
5. 后端 `go build` / `go vet` 通过；依赖为可商用开源许可、精确版本，不引入商业授权组件。
6. 不含自带授权校验、联网回传或后门。
7. 建议提供升级说明、不兼容变更与已知限制，不夸大功能。

### free 与 pro 授权

free 插件不需要 `.lic`。pro 插件流程如下：

1. 作者提交插件包；平台审核通过后上架。
2. 买家购买；平台签发绑定插件、客户名、到期时间、可选域名的授权。
3. 客户安装并构建后，由平台超管在「插件管理」导入。`needRestart=true` 时重启；`false` 表示已生效。
4. 到期自动下线，路由 403、状态 `expired`；续费导入新授权恢复。发行方吊销后为 `revoked`。

`needRestart=true` 表示插件需重启才能完整启用，常见于站点根路径页面、启动期认证/身份扩展，或 `Starter.Start` 报错/panic 后 readiness 关闭。框架不会为“立即生效”修改运行中的主路由。

作者不应实现授权逻辑，框架统一校验。授权只防误用与随手分享，不防有能力的买家修改源码；真正保护来自合同、升级服务与支持。

开发 pro 插件时可签发隔离环境授权：

```bash
go run ./cmd/nexadmin plugin keygen
mkdir -p data/licenses
go run ./cmd/nexadmin plugin sign --key .dev-keys/private.pem \
  --plugin <id> --customer 测试 --expires 2027-12-31 --out data/licenses/<id>.lic
```

将 `keygen` 输出的 base64 公钥作为独立一行追加到本地 `config/license-keys.pub`，保留已有公钥与 `#` 注释，然后重启。**不得修改 `core/plugin/pubkey.go`、提交私钥，或把开发信任配置与测试授权随正式包分发。** 该文件受升级管理，升级后重新核对。自签授权不代替购买授权。

## 安全排障

| 现象 | 检查与处理 |
| --- | --- |
| `Start` 后接口 503 | 检查初始化是否阻塞、错误或 panic；修复后重启，观察 `needRestart` 与 `Retry-After: 1` |
| `plugin lint` 拒绝 | 检查静态注册、全局订阅、清单/路由/词条/三库迁移一致性；详见“校验附录” |
| 更新被拒绝 | 检查源码 SHA-256 是否偏离台账、`requires_nexadmin` 是否满足、包身份是否一致 |
| 市场校验失败 | **不得绕过**；不解压、不写 `plugins/`、不动 `plugins.go`，临时 zip 删除 |
| 授权 `invalid` | 检查 `domains` 与 `site.domain` / `site.domains` / `sso.issuer` 或首个 Host；开发本机可用 `license.allow_dev_hosts` |
| 授权 `expired` / `revoked` | 续签导入，或核对离线吊销清单与公钥；不联网回查 |
| 多节点重复执行 | 插件无现成分布式锁；后台任务自行防重，可参考 cron 的 `UPDATE ... WHERE last_slot < ?` 乐观抢占并检查影响行数 |

SHA-256 只证明字节与期望值一致，**不等于发布者签名**。来源认证使用 Ed25519 `.sig` 与固定公钥，两者互补。更多多节点边界见[监控与多实例](监控与多实例.md)。

## 停用与卸载

- 临时停用：在 `config/config.yaml` 写 `disabled_plugins: [<id>]` 并重启；插件完全不挂载，页面与 `plugin list` 显示 `disabled`。移除配置并重启恢复。
- 运行期停用：插件卡片开关调用 `POST /api/v1/plugins/<id>/enabled`，权限 `plugin:edit`，写入节点本地 `data/licenses/disabled.json` 并跨重启保留。
- 两处取并集，**配置优先**；配置停用的插件无法从页面开启，页面返回 400 并提示改配置。多节点不自动同步，应逐节点切换或分发配置。
- `plugin remove <id>`：删除 `plugins/<id>/`、`web/src/plugins/<id>/` 和 `plugins.go` 导入；**数据表与授权保留**，重装后数据恢复。重新编译并重启生效。
- `plugin remove --purge <id>`：**必须先停止服务并备份数据库**。除 remove 外，清理 `plg_<id>_%` 表（平台插件清平台库，tenant 插件清各租户库）并按清单菜单码删除 `sys_menu`。清单缺失时仍按前缀清表，菜单手工处理；授权保留。运行中拒绝执行；清库失败则不删文件，停服修复后可重试。
- pro 插件停用不需撤授权，但停用期间无授权导入入口，要导入先启用；free 插件没有授权闸门。

## 参考：运行期启停与多节点边界

### 立即生效与需要重启

立即生效：

- 插件自身路由按运行期状态判定；停用后请求 403 并带原因。
- `GET /plugins/active` 与侧栏 `MenuVisible` 使用同一判据，不保留通向 403 的菜单。
- 本轮 `PluginRuntime` 注册的事件与任务在节点停用时撤销，并取消已开始任务。

需要重启：

- `Starter.Start` 报错或 panic，readiness 已关闭。
- 已建立的 WebSocket / SSE；守卫只追加，不摘除。
- 用 `sync.Once` 创建的 service 单例。
- 停用后需重启拉起、但 Module 未实现 `plugin.RestartableStarter` 的 worker。

`RestartableStarter` 要求 `Start` 返回 `Done()`；ctx 取消且任务确认退出后，框架才会用新 ctx 再次 `Start`。**当前官方插件都未实现**，带 worker 的插件停用再启用需重启；重新启用会留下 `needRestart=true`，接口与菜单仍不可用。撤销不是代码热卸载，也不表示 worker 自动恢复。

上述行为只作用于当前节点。运行期停用清单不自动同步；`nexadmin plugin list` 只读磁盘与配置，不读该叠加层。

### 热挂载

只有实现 `plugin.RuntimeRoutes`、以 `RequiresRootRoutes() bool` 返回 `false`，且全部路由位于 `/api/v1/plugins/<id>/` 的“仅 API”插件，才可能在导入授权时即时挂载。当前官方插件未逐个声明，应以 `needRestart` 为准。

热挂载 `Dispatch` 与静态路由共用运行期闸门；未就绪同样 503 与 `Retry-After: 1`。

## 参考：覆盖安装与失败恢复

### 覆盖开关

`go run ./cmd/nexadmin plugin install --force <目录或zip>` 用于覆盖。三个放宽开关彼此独立，都必须在路径之前；安装子命令使用标准 `flag.Parse`，不解析位置参数后的选项。

- `--force`：只覆盖已安装插件；旧源码持久备份到 `data/plugins/backups/`，不含数据库与授权。
- `--allow-incompatible`：跳过 `requires_nexadmin`；仅 CLI，后台市场永不跳过。
- `--allow-modified`：源码相对台账 SHA-256 有本地改动或旧台账无基线时仍覆盖；默认拒绝，防止冲掉二开。

CLI 安装/卸载也写持久恢复记录。仅改源码不替换二进制时，之后重新编译不受旧 exe 哈希门禁影响。

### 后台市场安装

1. 环境预检：页面请求 `GET /api/v1/plugins/market/environment`，检查源码树、`go` / `npm`、web 依赖 `node_modules` 中的 vite/typescript 与受管重启能力；不就绪时逐项提示并置灰按钮。生产单二进制无源码与工具链，应在构建机派生项目操作后发布。
2. 批量更新：「全部更新」先下载并逐项预检，不写项目；再在一个回滚边界内落盘全部源码，最后只构建、重启一次。
3. 本地改动：台账 `data/plugins/installed.json` 保存源码 SHA-256；有改动或基线未知时后台要求确认，覆盖前备份到 `data/plugins/backups/`。
4. 包身份：目录条目 id/edition/version 与包内清单不一致即拒绝。
5. 上传临时 zip 在任务接手后无论成败都会删除。

安装、更新、批量更新或重建在源码变更与构建阶段失败时，恢复本次开始前的源码、依赖清单、前端产物、台账与可执行文件。每笔事务在 `data/plugins/recovery/job-*/` 保存 `manifest.json`、`events.jsonl`、源码快照与 `executable.backup`；候选/旧 exe 使用事务独有的 `exe.<job-id>.new` / `exe.<job-id>.old`。

未解决的 `prepared`、`activating`、`recovery_required` 阻止启动与新的源码变更。**事务提交后自动重启失败不在回滚范围**：源码、产物、台账与二进制可能已替换，须手动重启并核验版本与插件状态。

停服后使用：

```bash
nexadmin-server recover-plugin-change --status
nexadmin-server recover-plugin-change --rollback --yes
nexadmin-server recover-plugin-change --accept-current --yes
```

- `--rollback --yes` 仅在恰好一笔未解决事务时自动选择；多笔拒绝。无未解决事务时选最新 `ready`。
- `--accept-current --yes` 必须先回退全部未解决事务，再接受最新 `ready` / `restored` 之外的当前源码与二进制。
- 恢复与安装、卸载、重建共用 `.nexadmin-plugin.lock`。
- 替换过二进制的记录在启动时先核对运行程序路径与 canonical exe 路径，再核对 SHA-256；从副本或旧 `.old` 启动会被拒绝。仅改源码的记录无此门禁。
- `.initializing` 标记用于识别清单写入前异常退出，只会留下可忽略的初始化残留；裁剪旧恢复点时同步删除旧 exe。

**恢复不含数据库、授权、上传文件或用户数据**，已执行的数据变更须另行备份或人工处理。`remove --purge` 不属于自动回滚；单个旧 exe 不含旧源码、依赖、前端产物、台账或运行数据，不是完整恢复点。

## 参考：市场校验、签名与发布

### 校验优先级

市场安装会把下载源码交给 `go build` / `npm build`，所以 `market.Download` 在**解压之前**校验字节；实现见 `core/plugin/market/verify.go`。

| 来源 | 条件 | 取不到时 |
| --- | --- | --- |
| 目录 `checksum`：zip 的 SHA-256，64 位十六进制；`versions[].checksum` 覆盖旧版本 | 填了必须匹配 | 值非法直接拒绝 |
| 目录 `checksum_url`：http(s) 的 `sha256sum` 文件 | 填了必须匹配 | 拉取或解析失败即拒绝 |
| 官网侧文件：`url` 指向 `<站点>/plugins/<id>/download` 时自动取同路径 `.sha256` | 取到必须匹配 | 404 表示无校验值，回退默认策略 |
| 三者均无，如 GitHub `repo` zipball、无侧文件直链 | —— | 默认告警放行；`NEXADMIN_MARKET_REQUIRE_CHECKSUM=1` 改为拒绝 |

默认放行是因为空 `ref` 跟随默认分支、字节会变，无法预先固定校验值；拒绝会使现网一键安装失败。放行只诚实记录“未做完整性校验”，不等于安全。严格部署应设 `NEXADMIN_MARKET_REQUIRE_CHECKSUM=1`、补充校验字段，或改走官网端点。

校验失败**不可绕过**：不解压、不写 `plugins/`、不动 `plugins.go`，临时 zip 当场删除；`--force`、`--allow-incompatible`、`--allow-modified` 均无效。错误 key `plugin.market.checksum_*` 在 `core/i18n/locales/{zh-CN,en-US}.yaml` 同步维护。

SHA-256 防传输/缓存替换与目录包不一致；校验值与包来自同一通道时不能证明发布者身份。Ed25519 `.sig` + 固定公钥负责来源认证。

官网 `/plugins/<id>/download` 自己拉源码重打包（`market.Package`）时不校验，因为它正是产出 `.sha256` 的一侧；只有客户端 `Download` 校验。`nexadmin plugin install <本地 zip>` 无目录可比对，可信度由文件提供者负责，需要时先 `nexadmin plugin verify`。

### 官网下载与签名

`config/plugin-market.yaml` 同时驱动后台市场与官网，改完即生效。`plugin market sync` 只导出 JSON（默认 stdout，`--docs` 写指定目录），不再驱动展示。

| 入口 | 行为 |
| --- | --- |
| `/plugins` | 搜索、分类、free/pro 筛选 |
| `/plugins/<id>` | 详情、安装方式、授权说明 |
| `/plugins/<id>/download` | 按 `url` 或 GitHub `repo`/`ref` 拉源码，`subdir` 定位，核对包内 id/edition/version 后重打包；缓存 6 小时，每 IP 每分钟 30 次，返回 `X-Checksum-SHA256` |
| `/plugins/<id>/download.sha256` | `sha256sum` 格式，可 `sha256sum -c`；zip 时间固定 1980-01-01，同源码字节一致 |
| `/plugins/index.json` | 机器可读目录：下载地址、安装命令、源码地址 |
| 后台一键安装 | 跳转 `/admin/system/plugin?tab=market&plugin=<id>`，登录后筛选到该插件 |

目录 `edition` 必须与包一致；`subdir` 只接受仓库内相对路径。文档站市场页只留说明与入口，浏览、下载、安装在官网 `/plugins`。

- 可选 `screenshots` / `changelog_url` / `versions` 用于截图与版本历史；旧版本须在 `versions` 填 GitHub tag `ref`，用 `?version=` 获取。
- 官网进程设 `NEXADMIN_MARKET_SIGN_KEY=<PKCS8 PEM 私钥>` 后提供 `.sig` 与 `/plugins/signing-key.pub`；用 `nexadmin plugin verify --sig <文件> --key <公钥文件> <zip>` 校验。这是**市场实例对最终包的 Ed25519 签名**（SHA-256 摘要），不是发布者签名；客户站点可用自己的密钥。
- 目录 `i18n` 映射本地化名称/简介；分类、待定/免费占位价与日期由官网语言字典处理。
- 公开下载按次计数；匿名 1–5 星，同 IP 同插件一条，可改分或 `score=0` 取消；后台安装不计数。
- 私有/自建 GitHub 用 `NEXADMIN_MARKET_GITHUB_API` 覆盖 API 根地址。

官网语言清单、字典、按语言发布与文档/CMS 分工由 website 插件负责；作者无需处理。见[配置参考](配置参考.md)的 region / languages 与[监控与多实例](监控与多实例.md)“官网验收补充”。

## 参考：plugin lint 校验清单

`plugin lint` 不执行插件代码，安装、打包与后台重建会自动调用；它不做 TS 类型检查。检查项：

1. 版本为合法 SemVer；Go 入口只有一个 `plugin.Register(plugin.Plugin{Module: ...})` 字面量，拒绝动态注册。旧写法里填了的 ID/Name/Version/Edition 仍须与清单一致（支持字符串常量与 `plugin.Free/Pro`）。
2. 入口 `init` 只允许静态注册；禁止全局事件/任务注册，运行期扩展必须经 `d.PluginRuntime`。
3. 静态 `export const routes` 的 path/perm 与菜单对应；隐藏辅助路由须 `hidden: true`、不写菜单且权限属于本插件。
4. mock 可选，存在时非空；中英文 key 集合一致，覆盖静态 `t(...)` / `i18nKey` 与菜单标题；动态 key 只接受固定字面命名空间。
5. 有迁移时 mysql/mariadb/postgres 同名文件集合一致。
6. `common.*`、`dataTable.*`、`localeForm.*` 来自宿主语言包。

普通路由还须有同路径前端页面。外链菜单无前端路由，按 `perm` 的 `<插件id>:<动作>` 识别归属并应用 active 三态；ID 必须合法，无合法插件命名空间的外链跳过此过滤。后端菜单查询也按运行期可用性收口，避免停用后留下 403 入口。

## 参考：高级扩展

### 租户删除保护

模块实现 `nexadmin/core/tenant.Provider`，启用模块与插件在启动时自动收集，不扫描数据库：

```go
func (*module) TenantTables() []tenant.Table {
    return []tenant.Table{{Name: "plg_cron_job", Column: "tenant_id"}}
}
```

只声明真实、按租户隔离的业务表；软删除行也阻止删除。待处理任务、重试、回调、外键关联等删除后仍被引用的数据必须注册。平台共享配置、纯审计/用量/历史表可按保留策略不声明；停用模块或插件不参与。注册表只回答能否删除，不级联清数据，也不改成散落硬编码清单。

### 导入中心数据源

实现 `pkg/importspec.Provider` 即可接入。契约在中立包，提供方不反向依赖 imports 插件：

```go
func (m *module) ImportSources(db *gorm.DB) []importspec.Source {
    svc := NewService(db, zapLog{zap.NewNop()})
    return []importspec.Source{{
        Name: "crm_customers", Title: "客户导入", TitleKey: "imports.source.crm_customers.title",
        Columns: []importspec.Column{
            {Key: "name", Label: "客户名称", LabelKey: "imports.source.crm_customers.name", Required: true, Example: "张三"},
        },
        Handler: func(ctx context.Context, row int, vals map[string]string) error { /* 逐行落库 */ },
    }}
}
```

- 在 `core/i18n/locales/zh-CN.yaml` 与 `en-US.yaml` 的 `imports.source.<来源名>` 下补 `title` 与每列 key，中英路径一致：

```yaml
imports:
  source:
    crm_customers:
      title: 客户导入
      name: 客户名称
      phone: 手机号
      remark: 备注
```

- `imports.source.<Source.Name>.title` 对应 `TitleKey`，每个 `Column.Key` 对应同名 `LabelKey`。两处声明须一致：`Source{Name: "crm_customers"}` ↔ `imports.source.crm_customers`，`Column{Key: "name"}` ↔ `imports.source.crm_customers.name`。列键不加 `title.` 前缀；写错不报错，退回 `Title` / `Label`。`TitleKey` / `LabelKey` 留空始终用兜底文案，仅单语言来源可省略。
- 行内错误文案（如 `dict_data.sort_invalid`）放在同一来源块，由 `Handler` 用 `i18n.T(ctx, key)` 翻译后返回，不把 `crm.name_required` 这类 key 原样放进报告。
- 挂载时自动收集，先 `core.UnwrapModule` 拆包；重名 warning 并跳过，不 panic。内置示例为 `crm_customers`（`plugins/crm/import.go`）与 `dict_data`（`modules/system/dict/importsource.go`）。
- 有 `TitleKey` / `LabelKey` 时按请求语言渲染，解析识别**所有已配置语言**的表头；新增语言同步补 key。
- `Handler` 只处理一行；返回 error 记该行失败，其余继续。大文件在 `context.Background()` 协程运行，租户与语言从台账行还原；用传入 `ctx`，不缓存请求状态，租户落库自行建立租户上下文。
- 按业务键“命中更新、未命中新建”，避免重复导入翻倍。

## 参考：授权与框架边界

- 域名：`domains` 精确匹配或 `*.example.com` 通配；站点域名取 `site.domain` / `site.domains` / `sso.issuer`，都无则首个请求 `Host`；本机可用 `license.allow_dev_hosts`。不匹配为 `invalid`、路由 403；未写 `domains` 表示不绑定。
- 到期：无需重启；`CheckEvery` 默认每小时刷新页面，每次进入路由仍实时判定。
- `requires_nexadmin`：挂载与 CLI 安装都校验；不满足不挂载并为 `invalid`。CLI 可 `--allow-incompatible`，后台不可；空值或开发环境版本未知放行，无法解析视为不满足。
- 吊销：不联网回查。发行方用 `plugin revoke` 或授权后台导出签名 `config/license-revoked.json`，随升级包分发；命中序列号为 `revoked`、403，文件变化无需重启。
- 离线吊销只是辅助手段：买家可删清单或改源码，无序列号旧授权无法单独吊销；应缩短有效期并续签。私钥泄露或整体作废时，从 `config/license-keys.pub` 或内置集合移除公钥，该钥授权全部失效。
- 多公钥：内置 + 附加文件，每行 base64，`#` 注释；license `kid` 选钥，旧无 `kid` 依次尝试。轮换先加新钥，旧授权过期后删旧钥。内置是开发公钥，正式发行前必须替换，`nexadmin release check` 会拦截。

## 参考：常见问题

**可以只做前端或后端吗？** 纯后端可无 `web/`，按需填写 `menus`。纯前端包不受安装器支持：缺 `backend/` 会被 `plugin lint` 与安装器拒绝；只改前端页面应使用页面覆盖机制。

**需要改内置功能怎么办？** 不允许。需要扩展点时向框架提需求，不通过改 core 或 framework 绕过。

**框架升级会弄坏插件吗？** 插件依赖 `core/` 与 `framework/` 公开接口；不兼容变更会在升级说明标注并反映在 `requires_nexadmin`。

**如何发布新版？** 修改 `plugin.yaml` 的 `version`，追加迁移，`plugin pack` 后重新提交；已发布迁移不改。发行方维护 `config/plugin-market.yaml`，官网与后台立即读取；客户后台一键安装，pro 由运行期授权闸门控制。
