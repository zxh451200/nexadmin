---
title: 快速开始
summary: 从准备、派生和初始化，到登录验收、接入真实 API、按需安装插件和上线检查。
---

# NexAdmin 快速开始

读完并完成下面的步骤，你会有自己的项目、可登录的本地后台、已验证的真实 API，以及一个按需安装的插件。

**业务开发从派生项目开始，不要在框架母版里写业务代码。** 除第 1 步外，命令都在派生项目根目录运行。

## 先走最短路径

1. **准备**：装好 Go、Node/npm，并准备一个可连接的空数据库。
2. **派生**：从母版生成自己的项目，进入新目录。
3. **初始化**：构建并启动服务，在本机打开初始化向导。
4. **登录验收**：用自己创建的超管登录，确认工作台、用户和角色可用。
5. **接真实 API**：关闭 mock，让前端连接真实后端和数据库。
6. **按需插件**：安装需要的插件；专业插件还要导入授权。
7. **上线**：完成迁移、备份恢复、权限、租户与外部集成的真实验收。

每一步的完成标志见下文。

![派生、构建、初始化、登录四步](/website-assets/docs/quickstart-flow.zh.svg)

## 准备环境

1. 准备 **Go 1.27.3+、Node 22 与 npm**。
2. 准备一个可连接的**空 MySQL / MariaDB / PostgreSQL 数据库**。初始化会建表并写入种子数据，不要直接指向已有业务库。
3. 确认能联网安装首次依赖。

**完成标志**：开发命令可运行，数据库连接信息可用，库里没有需要保留的业务表。

## 派生自己的工程

1. 在框架母版根目录执行下面的命令。下例适用于 Linux / macOS / Git Bash：

   ```bash
   go run ./cmd/nexadmin new myapp --out ../myapp --module example.com/myapp
   cd ../myapp
   ```

2. 把项目名、输出目录和 Go module 路径换成自己的值。
3. 按需要选择插件，再阅读生成项目的 `AGENTS.md` 与 `.nexadmin.manifest.json`。

**完成标志**：输出目录已生成，你已进入派生项目根目录。输出目录必须不存在或为空，且不能位于母版目录内部。

默认不初始化 Git、不提交；只带 `totp`（两步验证，一种登录安全基线），不需要 MFA 时可加 `--without-totp`。业务代码放 `internal/`，页面放 `web/src/pages/`，迁移放 `migrations/business/`，配置只覆盖 `config/config.yaml`。升级边界见[二次开发指南](二次开发指南.md)。

## 构建并初始化

1. 在派生项目根目录构建并启动：

   ```bash
   sh scripts/build.sh
   ./bin/nexadmin-server start
   ```

   Windows 原生终端使用以下命令，不能把它们当作 Bash 语法：

   ```bat
   scripts\build.bat
   bin\nexadmin-server.exe start
   ```

2. 打开 `http://localhost:8080/admin/setup`。端口以配置和启动输出为准。
3. 依次完成 **环境检查 → 数据库 → 缓存 → 管理员与站点 → 可选配置 → 确认执行**。
4. 填入并测试真实数据库连接。单实例体验可选 memory 缓存；多实例必须使用共享 Redis / Valkey。
5. 创建自己的超管账号和强密码。**没有通用默认登录密码。**
6. S3、AI 等可选配置可先留空；留空不代表这些外部集成已经验收。
7. 确认执行，让向导写入配置、迁移、种子数据、管理员和初始化标记。

**完成标志**：向导显示完成，初始化标记已写入，可以打开登录页。

> **警告：**
> 默认只允许本机直连初始化，代理转发不算本机。远程初始化必须显式允许，并提供控制台一次性令牌；也可按[部署与运维指南](部署与运维指南.md)使用 `init --config`。不要为了初始化方便直接把服务暴露到公网。

## 登录并验收

1. 打开 `/admin/login`，用刚创建的超管账号登录。
2. 确认工作台能显示本租户统计。
3. 打开用户管理、角色管理，确认页面和菜单可用。
4. 用一个非超管账号尝试直接调用平台全局管理接口，确认被拒绝。

**完成标志**：超管能登录并看到工作台、用户和角色；非超管不能绕过菜单隐藏直接调用平台接口。

初始化默认不写入演示数据；只有显式选择“导入演示数据”或设置 `optional.demoData=true` 时才写入。演示数据仅供体验，生产环境不要启用。系统设置、语言、全局菜单、插件安装与授权、备份、租户和套餐属于平台全局管理，只交给平台超管，不要分配给普通租户角色。

## 接真实 API 开发

1. 先停掉上一节启动的后台进程，避免端口冲突：

   ```bash
   ./bin/nexadmin-server stop
   go run ./cmd/server
   ```

2. 另开终端，在同一项目根目录关闭 mock 并启动前端：

   ```bash
   VITE_MOCK=false npm --prefix web run dev
   ```

   PowerShell 使用 `$env:VITE_MOCK='false'; npm --prefix web run dev`。

3. 打开 `http://localhost:5173/admin/`。Vite 把 `/api` 代理到 8080，此时使用的是真实数据库和刚创建的账号。
4. 生成业务模块骨架，再补业务逻辑：

   ```bash
   go run ./cmd/nexadmin add module article --fields "title:string,status:dict(sys_status)"
   ```

5. 新增后端模块后重启开发后端，并按迁移策略处理新迁移。
6. 运行开发检查：

   ```bash
   go build ./... && go vet ./... && go test ./...
   (cd web && npx tsc --noEmit && npx eslint src)
   ```

**完成标志**：页面通过真实接口读到数据，新增操作写入真实数据库，权限按预期生效，上述检查通过。

母版和默认派生项目的 `web/.env.development` 都是 `VITE_MOCK=true`。直接运行 `npm --prefix web run dev` 会使用模拟接口，只适合先做页面，不能证明数据库、权限或插件挂载有效。只有显式值 `true` 才开启 mock；生产 `.env.production` 为 `false`，构建时不要覆盖成 `true`。联调无需修改框架的 `.env.development`。

## 按需安装和使用插件

![插件从源码到生效：免费插件装完即用，专业插件要导授权，涉及根路由的必须重启](/website-assets/docs/plugin-lifecycle.zh.svg)

### 免费插件

定时任务、代码生成器、导入中心等通用能力不需要授权文件。下面用定时任务走一遍。

1. 命令行安装。前提是 `cron.zip` 已在项目根目录：

   ```bash
   ./bin/nexadmin-server stop
   go run ./cmd/nexadmin plugin install ./cron.zip
   sh scripts/build.sh
   ./bin/nexadmin-server start
   ```

2. 也可在开发模式（`go run ./cmd/server`）下打开 `http://localhost:8080/admin/system/plugin` →「插件市场」。
3. 找到标着「免费」的「定时任务」，点「安装」，等待进度完成。
4. 刷新页面，确认状态为「已启用」。
5. 验证：插件管理页的 cron 状态为 `active`；在 `/admin/plugins/cron/jobs` 新建一个 5 分钟后执行的任务；`logs/nexadmin.out` 能看到调度器启动日志。

**完成标志**：状态为 `active`，任务到时执行，调度器日志已出现。

> **注意：**
> 母版和官方发行包默认编译 `totp`，`nexadmin new` 也会带上；其他免费插件按需安装。`ldap` 校验密码，`totp` 在登录成功后要动态码，两者不冲突。但**不要同时启用 `ldap` 和 `identity` 的目录登录源**：它们都注册外部认证器，只会有一个生效，最难排查的是“配了却不生效”。

### 专业插件

工作流、数据审计、支付中台等能力需要单独授权。

1. 向发行方获取 `.lic` 授权文件。
2. 按免费插件的安装步骤把源码编译进项目。
3. 在插件管理页选中插件，粘贴 license 内容。
4. 提示需要重启时执行 `./bin/nexadmin-server restart`。
5. 重新进入插件功能，确认菜单、接口和授权状态正常。

**完成标志**：插件授权有效，功能入口可用，实际接口返回成功。

> **警告：**
> 授权只激活**已经编译进二进制**的插件。访问域名与授权绑定不一致、授权过期、`requires_nexadmin` 版本范围不匹配，都会导致失效；到期后自动禁用。`needRestart=true` 表示插件涉及根路由或启动期认证扩展，必须重启才能完全启用。

## 管理授权、停用与日常启停

1. 免费插件不需要 `.lic`。专业插件由平台超管在「插件管理」导入，文件保存在 `data/licenses/<id>.lic`。
2. 临时停用插件：在用户配置 `config/config.yaml` 的 `disabled_plugins` **完整列表**中加入插件 ID，然后重启。
3. 恢复插件：从列表中移除该 ID，再重启。
4. 需要删除源码时使用 `plugin remove <id>`；删除后重新构建并重启。数据库表和授权文件会保留。
5. 日常启停使用：

   ```bash
   ./bin/nexadmin-server status
   ./bin/nexadmin-server stop
   ./bin/nexadmin-server start
   ./bin/nexadmin-server restart
   ```

**完成标志**：`status` 显示预期状态，目标插件按需启用或停用。

> **警告：**
> 不要把会清表的 `--purge` 当成普通停用。`--purge` 会删除插件表及迁移记录，**必须先停服并备份数据库**。

启停命令管理由 `start` 拉起的进程；前台 `go run` 用 Ctrl+C；systemd / 容器用各自的管理器。Windows 使用 `bin\nexadmin-server.exe`。

## 上线前验收

1. 按[部署与运维指南](部署与运维指南.md)在真实数据库执行迁移，并验证备份恢复。
2. 清理演示数据，核对权限与租户隔离。
3. 验证实际使用的 S3、AI、短信、支付等外部集成。
4. 按选定部署方式启动，验证登录、真实 API、插件和关键业务流程。
5. 重新构建并部署，让 `docs/` 中的文档更新生效。

**完成标志**：真实环境的关键流程通过，备份可恢复，非超管接口被拒绝，租户之间不能越权访问。构建和单元测试不能替代这些检查。

更多接口与权限见[功能与权限清单](features.md)，插件结构见[插件开发指南](plugin-development.md)。产品介绍、新闻和营销内容放在官网 CMS，不另抄一份技术正文。官网插件默认不随派生项目安装。

## 参考：实现与边界

### 派生选项与目录

| 选项 | 结果 |
| --- | --- |
| 默认 | 只带 `totp` |
| `--plugins cron,codegen` | 点名插件及其 `web/src/plugins/<id>` 一起派生，写回 `plugins/plugins.go`；模板中不存在该 ID 时命令报错 |
| `--plugins basic` | 带全部 free 插件，无需授权即可使用 |
| `--plugins standard` | 带 basic，以及报表 / 审计 / 安全三个 pro 插件；随包编译，导入授权后生效 |
| `--with-plugins` | 带母版全部插件，只在照搬母版时使用 |

### 构建与启动边界

- `scripts/build.sh` 先执行 `npm ci` 和前端构建，再用 `-tags embedweb` 编译，产物为 `bin/nexadmin-server`，重建约需 30 秒。
- 必须从项目根目录启动，不要进入 `bin/`；配置、迁移、插件清单和数据路径都依赖项目根目录。
- `go run ./cmd/server` 不嵌入后台 SPA，不能单独在 8080 提供初始化向导页面。

### 授权规则

| 情况 | 处理方式 |
| --- | --- |
| 提示需要重启 | 根路由或启动期认证扩展只能在服务启动时加载；其他插件导入授权后立即生效 |
| 判断免费或收费 | 市场卡片标「免费」，专业插件显示价格或「待定」 |
| 更换域名 | 授权绑定客户名称和域名，原则上不可转让；联系发行方重发 |
| 想试用专业插件 | 没有自动试用机制；联系发行方获取临时授权 |

域名绑定、有效期和 `requires_nexadmin` 版本范围必须同时满足，不承诺所有插件都能热激活。免费 / pro 是运行期分类，不是法律许可声明；价格、退款与知识产权条款不在本文定义。

### 文档与语言

- 技术文档唯一真源是本仓库 `docs/`，包含 `docs/en/`。官网文档区渲染嵌入的 Markdown，修改后需重建部署。
- 语言清单来自 `sys_language`。源码字典和 Markdown 更新需要重建；语言集合或 URL 路由前缀变化需要重启。
- 文档按稳定语言 Code 定位：`zh-CN` 使用中文源，英文使用 `en/`，其余语言使用 Code 的小写主段，不随可修改的 URL 前缀移动文件。
