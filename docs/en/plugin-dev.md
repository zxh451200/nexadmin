---
title: Plugin Development Guide
summary: Build a plugin from edition choice and scaffolding through real-database acceptance, packaging, review, licensing, and security troubleshooting.
---

# NexAdmin Plugin Development Guide

Read this guide to build a NexAdmin plugin, verify it against real APIs and databases, package and install it, and complete review, licensing, and security troubleshooting.

## Shortest development path

1. Choose an edition: `free` for free plugins, `pro` for paid plugins.
2. Scaffold with `plugin create` in a derived project, or prepare a source package from the cron example.
3. Build backend and frontend: register the module, routes, permissions, three-engine migrations, and UI.
4. Verify for real: connect to the actual backend and database; check APIs, migrations, menus, lifecycle, and isolation.
5. Package and install: run `plugin lint`, then install, build, and run in a clean derived project.
6. Review and license: submit feature and verification notes; the platform issues pro licenses.
7. Troubleshoot security: inspect lifecycle, integrity checks, licensing, SSRF, and duplicate work across nodes.

A plugin is a **source package, not a binary**. Installation places source in agreed directories and then recompiles it; Go cannot hot-load code at runtime.
One plugin contains a backend Go package, a frontend directory, and `plugin.yaml`. Install and uninstall never modify framework code. Plugins may depend only on `core/` and `pkg/`; never modify the framework or import built-in modules or other plugins. Backend third-party dependencies are resolved by `go mod tidy` after installation; plugin packages do not ship a `package.json`, so frontend third-party dependencies (such as `bpmn-js` for workflow or `qrcode.react` for TOTP) are carried centrally by the host `web/package.json` and must stay in sync when upgrading plugins or the host.

Base services and optional general-purpose plugins are free; business enhancements are paid. This guide uses the free cron plugin as the example. Obtain its released free package from the vendor marketplace or standalone plugin source repository.

Framework source packages and default `nexadmin new` projects include neither cron nor a paid cron example. The guide is for developers who know Go (Gin + GORM) and React.

## Choose an edition

| Edition | Licensing | Delivery |
| --- | --- | --- |
| `edition: free` | No license validation | Install source, build, and restart |
| `edition: pro` | Buyer imports a platform-issued license | Available when licensed and ready |

The master and official release packages contain no plugin source code. All 34 optional plugins (including free `tenant`, `sso`, `monitor`, `backup`, `realname` and others) are registered in `config/plugin-market.yaml` and compiled in on demand; `nexadmin new` includes no plugins by default; install them on demand. Free / pro is defined by each plugin's `edition`. See the [Quickstart](quickstart.md) for free-plugin verification.

## Scaffold the plugin

1. Prerequisites: derive a project using the [Quickstart](quickstart.md). Do not write business plugins in the framework template.
2. Action: run the command below. An existing target is never overwritten.

```bash
go run ./cmd/nexadmin plugin create <id> --out <dir> [--name <name>] [--edition free|pro]
```

3. Action: replace the sample ID, permission prefix, and table prefix. Replace example `nexadmin/...` imports with the derived project's Go module path.
4. Done: the package has the structure below, and `plugin.yaml` is in the zip root or its single top-level subdirectory.

```text
cron/                         # directory name = plugin id
├── plugin.yaml               # required
├── backend/                  # installed to plugins/cron/
│   ├── plugin.go             # registers in init()
│   ├── *.go
│   └── migrations/
│       ├── mysql/001_init.sql
│       ├── mariadb/001_init.sql
│       └── postgres/001_init.sql
└── web/                      # installed to web/src/plugins/cron/
    ├── route.tsx
    ├── api.ts
    ├── cron.mock.ts          # optional, backend-free demo only
    ├── CronPage.tsx
    └── locales/{zh-CN,en-US}.json
```

Alternatively, copy `web/` to `web/src/plugins/<id>/`, copy `backend/` to `plugins/<id>/`, and copy the package-root `plugin.yaml` to `plugins/<id>/plugin.yaml`.

The directory must exactly match the manifest `id`, such as `i18n-editor`, never `i18neditor`; the Go package name may differ. Add `_ "nexadmin/plugins/<id>"` between the marker lines in `plugins/plugins.go`; the install command does this automatically.

## Fill in plugin.yaml

1. Prerequisites: decide the plugin ID, version, edition, table ownership, and menus.
2. Action: follow the example. Name, version, and edition live only in the manifest; Go registration does not repeat them.
3. Done: `plugin lint` passes and permissions, routes, and menus correspond.

```yaml
id: cron                     # lowercase letters/digits/hyphens, globally unique, max 48
name: Scheduled Jobs
version: 1.0.0
description: Scheduled jobs (5-field scheduling, run now, failure retry, run logs)
author: NexAdmin
edition: free                # paid plugins use pro
requires_nexadmin: ">=0.1.0"
migration_target: platform     # platform (default) | tenant

menus:                       # idempotently written into sys_menu on install/mount
  - parent: /system          # directory uses path; button uses menu perm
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

- Every permission starts with `<id>:`; installation enforces this.
- Menu copy uses i18n keys, never hard-coded Chinese. Buyers assign role visibility in Role Management.
- `migration_target` defaults to `platform`. A `tenant_id` column does not move a table into a tenant database.
- Declare `migration_target: tenant` only when every table is physically tenant-split and queries do not join control-plane data.
- With `database.isolation`, platform-plugin tables belong in `platform_tables` and tenant-plugin tables in `tables`; manifest and config must agree. Workflow uses platform storage, so all five `plg_workflow_*` tables belong in `platform_tables`. See the [Configuration Reference](config.md).

## Build the backend

### Register the module and APIs

1. Prerequisites: decide `<id>`, permission codes, and tables.
2. Action: statically register the plugin in `init()` and routes in `Register`.
3. Done: APIs live under `/api/v1/plugins/<id>/...`, each protected by `core.Perm(...)`.

```go
package cron

import (
    "context"
    "github.com/gin-gonic/gin"
    "nexadmin/core"
    "nexadmin/core/plugin"
)

func init() {
    // Name, version, and edition come from plugin.yaml; the plugin ID is Name().
    plugin.Register(plugin.Plugin{Module: &module{}})
}

type module struct{}

func (*module) Name() string { return "cron" } // must equal the id in plugin.yaml

// r is already /api/v1 and requires login by default.
func (m *module) Register(r *gin.RouterGroup, d *core.Deps) {
    g := r.Group("/plugins/cron")
    g.GET("/jobs", core.Perm("cron:list"), listJobs(d))
    g.POST("/jobs", core.Perm("cron:edit"), createJob(d))
}
```

Backend conventions:

| Item | Requirement |
| --- | --- |
| Tables | `plg_<id>_`, such as `plg_cron_job` |
| Permissions | `<id>:`, such as `cron:list`; the backend is authoritative. Wildcards such as `module:*` may assist frontend UI |
| Dependencies | Only `core/` and `pkg/`; never modify core/framework or import built-in modules or other plugins |
| Primary keys | Snowflake IDs (`pkg/idgen`), serialized as strings in APIs |
| Tenant data | Tables carry `tenant_id`; every query includes the current tenant condition |
| Outbound requests | Prevent SSRF: forbid internal and loopback addresses and set timeouts; see cron's `ssrf.go` |
| Built-in tables | Do not query other modules' tables directly. If unavoidable, use table-name constants and handle absence without panicking |

`core.Deps` provides `DB`, `Cache`, `Auth`, `Log`, `Config`, nil-safe `Notify` (in-app/email/SMS/bot), nil-safe `Bus` (cross-instance broadcast), `PluginRuntime`, `OnClose`, `APIDoc`, plus the login-free `Public` and super-admin-only `Admin` route groups.

### Add database migrations

1. Prerequisites: confirm platform / tenant ownership and differences among the three engines.
2. Action: place same-named SQL under `backend/migrations/<engine>/` in mysql, mariadb, and postgres directories, numbered from `001_init.sql` and `002_xxx.sql`.
3. Constraint: **append only**. A released migration never changes; put changes in a new file.
4. Constraint: **structure only; no `INSERT` / `UPDATE` / `DELETE`**. Seeders own menus, dictionaries, templates, and existing-menu reconciliation; see `modules/system/menu/reconcile.go`.
5. Done: filename sets match; `migrate --dry-run` has no DML warnings; a real database applies files in name order without repeats.

The runner records versions and tokenizes per engine. It recognizes single/double quotes, MySQL/MariaDB backticks, escaped quotes, PostgreSQL dollar quotes, and executable comments; semicolons inside quotes, default expressions, and `DO` blocks are not split.

Check auto-increment/key types, `TEXT` defaults, booleans, and `ON UPDATE`. `DELIMITER` and stored-program syntax such as `CREATE PROCEDURE` / `FUNCTION` / `TRIGGER` / `EVENT` are rejected; use ordinary SQL or application code.

### Add background tasks

1. Choose: implement `plugin.Starter` for resident goroutines, process-local/cross-instance events, or async jobs. Job registration alone also requires `Starter`.
2. Action: initialize quickly in `Start`, launch resident work in a goroutine, and handle the supplied `ctx`.
3. Register: use only this run's injected `d.PluginRuntime`; global `event.Subscribe` / `job.Register` are forbidden.
4. Done: `Start` does not block; tasks work after readiness. Ending the run ctx revokes registrations and cancels started tasks.

```go
func (m *module) Start(ctx context.Context, d *core.Deps) error {
    go scheduler.Run(ctx) // non-blocking; ctx ends with the run or process
    return nil
}
```

Before each `Starter.Start`, the manager injects `d.PluginRuntime`, typed as `*core/lifecycle.Runtime`. Register extensions as follows:

| Runtime capability | Registration |
| --- | --- |
| Process-local events | `d.PluginRuntime.Subscribe(...)` |
| Cross-instance events | `d.PluginRuntime.SubscribeCluster(d.Bus, ...)` |
| Async jobs | `d.PluginRuntime.RegisterJob(type, handler)` |

The framework waits synchronously for `Start`. Before it returns, routes exist but the readiness gate rejects them with HTTP 503 and `Retry-After: 1`; `/plugins/active` and menus are unavailable.

An error or panic closes readiness and sets `needRestart=true`; routes remain but are rejected, and the fix requires a restart. Plugin readiness is not process-level `/readyz`.

## Build the frontend

1. Prerequisites: backend routes and permissions are fixed; the frontend lives at `web/src/plugins/<id>/`.
2. Action: export `routes` and match each route `path` to the `plugin.yaml` menu `path`.
3. Action: add both locales, pages, and APIs; mocks are optional.
4. Done: discovery needs no framework edits; the sidebar comes from server-side `sys_menu`.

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

Frontend rules:

| Item | Requirement |
| --- | --- |
| i18n | Namespace `plugin_<id>`; synchronize `locales/zh-CN.json` and `en-US.json`. Every dynamic-key value needs copy |
| Components | Use only `@/framework/components` and `@/framework/ui`, such as `DataTable`, `FilterBar`, `ResponsiveDialog`, `FormLayout`, `PageHeader`; never directly use `ui/table`, `ui/dialog`, `ui/sheet`, `ui/drawer` |
| Colors | Semantic tokens such as `bg-card`, `text-muted-foreground`, `border-border`; never `#fff` or `bg-blue-500` |
| Layout | Mobile first; logical classes `ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, never `ml-` or `pl-`; touch targets at least 40px on mobile |
| Forms and buttons | Prefer Select for enums, dictionaries, foreign keys, booleans, and time; icon buttons carry `aria-label` or `title` |
| Permissions | Gate buttons by permission; frontend UI is auxiliary and backend `core.Perm` remains authoritative |

The ESLint direct-primitive rule currently covers `src/pages/**` and built-in module pages, not `src/plugins/**`, so plugins receive no such warning and review must check manually. The color rule warns across `src/**`.

Routes merge as `framework` < `plugin` < `pages`; only `pages` overrides another owner. A plugin overriding a framework route or a same-owner duplicate fails the build. Explicitly set `requiresPlugin: '<id>'` when replacing a route that still depends on plugin activation; overrides do not inherit it.
Activation has three states: `undefined` means not loaded and temporarily filters contributions; `null` means backend unavailable and retains them; an array filters by enabled IDs. `null` is degraded display, not authorization; `/plugins/active` excludes the plugin until Starter readiness.

### Put a configuration page in System Settings

1. Choose: use this when the page is only a settings section, not a standalone sidebar entry.
2. Action: declare route `settings`; `component` points to a section without `PageContainer` / `PageHeader`. Keep the manifest menu at its original parent with `hidden: true`.
3. Action: redirect the legacy path with `<Navigate>` to `/system/settings?tab=<key>`. Do not reparent under `settings:list`: role assignment fills ancestors and would silently grant it.
4. Done: the section opens, the legacy path redirects, and the menu row still supplies its permission. Same-owner sections with the same `key` keep the first and warn.

```tsx
{
  path: 'system/map',
  component: () => <Navigate to="/system/settings?tab=maps" replace />,
  perm: 'maps:config',
  settings: { key: 'maps', group: 'integration', title: 'plugin_maps.menu', order: 100, component: lazy(() => import('./MapSettingsPage').then((m) => ({ default: m.MapSection }))) },
}
```

See `plugins/ldap/route.tsx` and `plugins/maps/route.tsx`.

### List states and dashboard cards

- Pass query `isLoading`, `isError`, `isFetching`, and `refetch` to `DataTable` / `TreeTable` as `loading`, `isError`, `retrying`, and `onRetry`, distinguishing initial failure from refresh failure with retained rows.
- Pass `hasFilters` after applying filters to distinguish empty from zero matches; use `hasActiveFilterValues` for server parameters. With pagination off, pass `total={data.total ?? data.length}`.
- Never submit a filtered subset as a full-list ordering. Disable it with `sortable.disabled` + `disabledReason` and explain why; tree tables use `reorderDisabledReason` and remove the sorting callback.
- Join list copy with `t('common.listSeparator')`, never hard-coded Chinese punctuation.
- Optional cards: export `cards: DashboardCard[]` from `web/cards.tsx`, using types from `@/framework/modules/dashboard/types`. Use `<plugin-id>-<meaning>` for `id` (only `[a-z0-9-_.]`, max 64), a plugin i18n key for `title`, a plugin permission for `perm`, and `React.lazy` with self-fetching data. A backend endpoint is required. Same-owner duplicate IDs keep the first and warn. See cron's `cron-overview`.

### Mocks and real-API integration

`web/<id>.mock.ts` may use `defineMock` / `createCrudMock` for a backend-free demo. `npm run dev` enables mocks; for real integration, start the backend and use `VITE_MOCK=false npm run dev`. Submission notes must list verified APIs, databases, and scenarios. Mocks are optional; real-API integration is not.

## Verify real APIs and databases

1. Prerequisites: source is in a derived project, real database/cache connections work, and a pro plugin has a development license.
2. Action: run `go run ./cmd/nexadmin plugin list`. Free shows `-` under `LICENSE`; pro shows `active` only after signature verification. This does not prove compilation or mounting.
3. Action: run `migrate --dry-run`; check three-engine SQL, no DML, table ownership, and target database. Then migrate the real database.
4. Action: build and start. A platform super admin checks runtime state, logs, menus, and actual APIs in Development & Security → Plugin Management; ordinary tenants receive only business permissions.
5. Action: disable mocks and verify CRUD, permission denial, tenant isolation, error reports, and page states; inspect database rows and file results.
6. Action: verify disable/enable, restart, and upgrade; document verified and unverified scope.
7. Done: APIs, database, menus, and lifecycle meet expectations. Since 2026-11-08 (commit 22ff72c), the repository has removed Go/frontend automated tests; Python helper tests under `scripts/ci` remain in CI. At minimum pass `go build ./...` and `go vet ./...`; builds and unit tests never replace real acceptance.

> Plugin migrations, menu writes, and hot mounting are not yet fully verified against a real database. State your verification scope and results explicitly.

## Package and install

1. Prerequisites: real API/database acceptance is complete; exclude `node_modules`, `.git`, license files, and keys.
2. Action: package and lint.

```bash
zip -r cron-1.0.0.zip cron/
go run ./cmd/nexadmin plugin lint cron-1.0.0.zip
```

3. Action: install, build, and inspect in a clean derived project.

```bash
go run ./cmd/nexadmin plugin install cron-1.0.0.zip
go run ./cmd/nexadmin plugin lint --layout source cron
go build ./... && go vet ./...
cd web && npx tsc --noEmit && npx eslint src
```

4. Action: after startup, check `plugins/plugins.go`, startup logs, and `GET /api/v1/plugins`; visit the real page and API.
5. Done: installation, migration, build, mounting, menus, and the business flow pass. `plugin list` reads only disk manifests and offline licenses; it does not prove blank imports, migrations, or mounting.

![Plugin lifecycle: free plugins work after installation; pro plugins need a license; root routes require a restart](/website-assets/docs/plugin-lifecycle.en.svg)

Repackage an installed plugin with `go run ./cmd/nexadmin plugin pack [--out <path.zip>] <id>`, producing a zip of `plugin.yaml + backend/ + web/`; `--out` precedes positional arguments. `release pack` packages the framework.

The installer rejects zip-slip archives and caps extracted file count and size. CLI `plugin install` / `plugin remove` automatically runs `go mod tidy` afterwards to fill or prune plugin dependencies (network or local module cache required). Install, remove, and rebuild serialize across processes through `.nexadmin-plugin.lock` at the project root, with a two-minute wait.

Only marketplace plugins in the ledger may be overwritten or removed by the marketplace; bundled sources are protected. Legacy unmanaged plugins require CLI `plugin remove --allow-unmanaged <id>`; the admin has no bypass.

## Submit for review and licensing

### Submission and acceptance

Submit a one-pager with features, screenshots, supported databases, verified/unverified scope, and pricing suggestion. Failed review is returned with reasons.

Required:

1. Complete manifest; conventional ID, permissions, tables, and API prefixes; append-only migrations for all three engines with no DML.
2. No changes to `core/`, `web/src/framework/`, or built-in modules, and no imports of built-in modules or other plugins.
3. Every API checks permissions; tenant queries include tenant conditions; no hard-coded secrets, user-data upload, unguarded SSRF, or requests without timeouts.
4. Frontend: mocks optional, zh/en copy complete, no hard-coded colors, mobile usable, `tsc` / `eslint` without errors, and real-API scope/results documented.
5. Backend `go build` / `go vet` pass; dependencies are commercially usable open source at exact versions, with no commercially licensed components.
6. No built-in license validation, phone-home, or backdoor code.
7. Recommended: upgrade notes, incompatible changes, and plain known limits without exaggeration.

### Free and pro licensing

Free plugins need no `.lic`. For pro plugins:

1. The author submits the package; after review, the platform lists it.
2. The buyer purchases; the platform signs a license bound to plugin, customer, expiry, and optional domains.
3. After source installation and build, a platform super admin imports it in Plugin Management. Restart when `needRestart=true`; `false` means active.
4. Expiry takes the plugin offline automatically with 403 and state `expired`; a renewed license restores it. Vendor revocation produces `revoked`.

`needRestart=true` means full activation needs a restart. Common cases are site-root pages, startup authentication/identity extensions, or a `Starter.Start` error/panic. The framework does not mutate the live router merely to claim immediate activation.

Authors must not implement licensing; the framework centralizes it. Licensing deters accidental piracy and sharing, not determined source modification. Real protection comes from contracts, upgrades, and support.

For isolated pro development, issue a development license:

```bash
go run ./cmd/nexadmin plugin keygen
mkdir -p data/licenses
go run ./cmd/nexadmin plugin sign --key .dev-keys/private.pem \
  --plugin <id> --customer Test --expires 2027-12-31 --out data/licenses/<id>.lic
```

Append the base64 public key from `keygen` as a separate line in local `config/license-keys.pub`, preserving existing keys and `#` comments, then restart. **Never modify `core/plugin/pubkey.go`, commit private keys, or ship development trust settings/test licenses in release packages.** The file is framework-managed during upgrades; recheck it afterward. Self-signed licenses do not replace purchased licenses.

## Security troubleshooting

| Symptom | Check and fix |
| --- | --- |
| APIs return 503 after `Start` | Check blocking initialization, errors, or panic; fix and restart, then inspect `needRestart` and `Retry-After: 1` |
| `plugin lint` refuses | Check static registration, global subscriptions, manifest/route/locale/migration consistency; see the validation appendix |
| Update refused | Check source SHA-256 against the ledger, `requires_nexadmin`, and package identity |
| Market checksum fails | **No bypass**; nothing is extracted or written under `plugins/`, `plugins.go` is untouched, and the temporary zip is deleted |
| License `invalid` | Check `domains` against `site.domain` / `site.domains` / `sso.issuer` or first Host; use `license.allow_dev_hosts` for local development |
| License `expired` / `revoked` | Renew/import, or inspect the offline revocation list and public keys; there is no online lookup |
| Duplicate work across nodes | No plugin distributed lock exists; implement deduplication. Cron uses optimistic `UPDATE ... WHERE last_slot < ?` and checks affected rows |

SHA-256 proves bytes match an expected value; it is **not a publisher signature**. Ed25519 `.sig` plus a pinned public key authenticates the source; the two are complementary. See [Monitoring & Multi-instance](monitoring-and-multi-instance.md) for more boundaries.

## Disable and uninstall

- Temporary config disable: set `disabled_plugins: [<id>]` in `config/config.yaml` and restart. Nothing mounts; the page and `plugin list` show `disabled`. Remove it and restart to restore.
- Runtime disable: the plugin card calls `POST /api/v1/plugins/<id>/enabled` with `plugin:edit`, writes node-local `data/licenses/disabled.json`, and persists across restarts.
- The two sources are unioned and **configuration wins**. A config-disabled plugin cannot be enabled from the page; the page returns 400 with guidance. Nodes do not sync automatically; switch each node or distribute configuration.
- `plugin remove <id>` deletes `plugins/<id>/`, `web/src/plugins/<id>/`, and the `plugins.go` import; **tables and license are kept**, so reinstall restores data. Recompile and restart.
- `plugin remove --purge <id>`: **stop the service and back up the database first**. Besides removal, drop `plg_<id>_%` tables (platform plugins: platform database; tenant plugins: each tenant database) and delete `sys_menu` by manifest menu codes. Without a manifest, tables are still dropped by prefix and menus are manual; the license is kept. Running services are refused. If database cleanup fails, files remain; stop, fix, and retry.
- Pro plugins may be disabled without revoking the license, but license import is unavailable while disabled; enable first. Free plugins have no license gate.

## Reference: runtime toggling and multi-node boundaries

### Immediate effects and restart requirements

Immediate:

- Plugin routes use runtime state; disabled requests return 403 with a reason.
- `GET /plugins/active` and sidebar `MenuVisible` use the same criterion, leaving no menu that leads to 403.
- Current-run `PluginRuntime` event/job registrations are revoked on local disable, and started jobs are cancelled.

Restart required:

- `Starter.Start` error/panic closed readiness.
- Established WebSocket / SSE connections; guards are appended, not removed.
- Service singletons created with `sync.Once`.
- Workers that must relaunch after disable unless the Module implements `plugin.RestartableStarter`.

`RestartableStarter` must provide `Done()` from `Start`; after ctx cancellation and confirmed task exit, the framework calls `Start` again with a fresh ctx. **No official plugin implements it yet**, so worker plugins need a restart after disable/re-enable. Re-enable leaves `needRestart=true`, with routes and menus unavailable. Revocation is not code hot unloading and does not automatically recover workers.

This applies only to the current node. Runtime disable files do not sync; `nexadmin plugin list` reads disk and config, not the overlay.

### Hot mounting

Only an "API-only" plugin implementing `plugin.RuntimeRoutes` with `RequiresRootRoutes() bool` returning `false`, and every route under `/api/v1/plugins/<id>/`, may mount immediately on license import. Official plugins have not declared this individually; follow `needRestart`.

Hot-mounted `Dispatch` shares the static runtime gate; before readiness it returns 503 with `Retry-After: 1`.

## Reference: overwrite installation and recovery

### Overwrite switches

Use `go run ./cmd/nexadmin plugin install --force <dir-or-zip>` to overwrite. The three relaxation switches are independent and must precede the path; the subcommand uses standard `flag.Parse` and does not parse options after positional arguments.

- `--force`: overwrite only an installed plugin; persist old source under `data/plugins/backups/`, excluding database and licenses.
- `--allow-incompatible`: skip `requires_nexadmin`; CLI only, never the admin marketplace.
- `--allow-modified`: overwrite despite local source changes against ledger SHA-256 or a missing legacy baseline. Default refusal protects customization.

CLI install/remove also writes persistent recovery records. Source-only changes do not replace the executable, so later compilation is not blocked by the old executable hash gate.

### Admin marketplace installation

1. Environment preflight: `GET /api/v1/plugins/market/environment` checks the source tree, `go` / `npm`, vite/typescript in `node_modules`, and managed restart. Per-item guidance and disabled buttons appear when unready. Production single-binary deployments have no source/toolchain; operate in a derived project on the build host and publish afterward.
2. Batch update: "Update all" downloads and pre-checks every package without writing, lands all sources in one rollback boundary, then builds and restarts once.
3. Local changes: `data/plugins/installed.json` stores source SHA-256. Changes or unknown baselines require confirmation; pre-overwrite sources are backed up under `data/plugins/backups/`.
4. Package identity: catalog id/edition/version must match the manifest.
5. Uploaded temporary zips are deleted after the job takes over, regardless of outcome.

Failures during source-change/build phases of install, update, batch update, or rebuild restore pre-run sources, dependency manifests, frontend artifacts, ledger, and executable. Each transaction has `data/plugins/recovery/job-*/` with `manifest.json`, `events.jsonl`, source snapshots, and `executable.backup`; executables use transaction-specific `exe.<job-id>.new` / `exe.<job-id>.old`.

Unresolved `prepared`, `activating`, or `recovery_required` records block startup and new source changes. **Automatic restart failure after commit is outside rollback scope**: sources, artifacts, ledger, and executable may already be replaced; restart manually and verify version and plugin state.

Stop the service and run:

```bash
nexadmin-server recover-plugin-change --status
nexadmin-server recover-plugin-change --rollback --yes
nexadmin-server recover-plugin-change --accept-current --yes
```

- `--rollback --yes` auto-selects only with exactly one unresolved transaction; multiple are refused. With none unresolved, it selects the newest `ready`.
- `--accept-current --yes` first rolls back every unresolved transaction, then accepts current sources/binary outside the newest `ready` / `restored` point.
- Recovery shares `.nexadmin-plugin.lock` with install, remove, and rebuild.
- Records that replaced the executable verify at startup that the running path matches the canonical exe path, then SHA-256; copied or old `.old` binaries are refused. Source-only records skip this gate.
- `.initializing` identifies a crash before manifest creation and leaves only ignorable initialization residue; pruning an old point also deletes its old executable.

**Recovery excludes databases, licenses, uploads, and user data**. Applied data changes need separate backups or manual handling. `remove --purge` is outside automatic rollback. One old executable lacks old sources, dependencies, frontend artifacts, ledger, and runtime data, so it is not a complete recovery point.

## Reference: market verification, signing, and publishing

### Verification precedence

Market installs pass downloaded source to `go build` / `npm build`, so `market.Download` checks bytes **before extraction**; see `core/plugin/market/verify.go`.

| Source | Condition | If unavailable |
| --- | --- | --- |
| Catalog `checksum`: zip SHA-256, 64 hex digits; `versions[].checksum` overrides old versions | Declared values must match | Malformed values are refused |
| Catalog `checksum_url`: http(s) `sha256sum` file | Declared values must match | Fetch/parse failure refuses install |
| Website sidecar: for `url` at `<site>/plugins/<id>/download`, fetch the same path + `.sha256` | Fetched values must match | 404 means no checksum and falls back |
| None, such as a GitHub `repo` zipball or plain link without sidecar | —— | Warn and continue by default; `NEXADMIN_MARKET_REQUIRE_CHECKSUM=1` refuses |

The default exists because an empty `ref` follows a changing default branch and cannot pin bytes; refusal would break current one-click installs. Continuing only logs honestly that integrity was not checked; it is not "safe." Strict deployments set `NEXADMIN_MARKET_REQUIRE_CHECKSUM=1`, add checksum fields, or use the website endpoint.

Verification failure **cannot be bypassed**: no extraction, nothing under `plugins/`, `plugins.go` untouched, and the temporary zip deleted. `--force`, `--allow-incompatible`, and `--allow-modified` do not affect it. Error keys `plugin.market.checksum_*` stay synchronized in `core/i18n/locales/{zh-CN,en-US}.yaml`.

SHA-256 guards transport/cache substitution and catalog/package mismatch; when value and package share a channel it cannot authenticate the publisher. Ed25519 `.sig` + pinned public key provides source authentication.

The website's `/plugins/<id>/download` repackaging (`market.Package`) does not verify because it produces `.sha256`; only client `Download` verifies. `nexadmin plugin install <local zip>` has no catalog value, so the file provider owns trust; use `nexadmin plugin verify` first when needed.

### Website downloads and signing

`config/plugin-market.yaml` drives both admin and website; changes apply immediately. `plugin market sync` only exports JSON (stdout by default, `--docs` to a directory), not website display.

| Entry | Behavior |
| --- | --- |
| `/plugins` | Search, categories, free/pro filters |
| `/plugins/<id>` | Details, installation, license notes |
| `/plugins/<id>/download` | Pull from `url` or GitHub `repo`/`ref`, locate via `subdir`, verify in-package id/edition/version, and repackage; 6-hour cache, 30 requests/min/IP, `X-Checksum-SHA256` |
| `/plugins/<id>/download.sha256` | `sha256sum` format, checked with `sha256sum -c`; zip timestamps fixed at 1980-01-01 for reproducible bytes |
| `/plugins/index.json` | Machine-readable download URLs, install commands, and source URLs |
| Admin one-click install | `/admin/system/plugin?tab=market&plugin=<id>`, filtering after login |

Catalog `edition` must match the package; `subdir` accepts only repository-relative paths. The docs-site marketplace page keeps only an introduction and links; browse/download/install live at website `/plugins`.

- Optional `screenshots` / `changelog_url` / `versions` drive screenshots and history. Old versions require a GitHub tag `ref` in `versions`, selected with `?version=`.
- Set website `NEXADMIN_MARKET_SIGN_KEY=<PKCS8 PEM private key>` to offer `.sig` and `/plugins/signing-key.pub`; verify with `nexadmin plugin verify --sig <file> --key <pubkey file> <zip>`. This is **the marketplace instance's Ed25519 signature over the final package** (its SHA-256 digest), not the author's; customer sites may use their own keys.
- Catalog `i18n` maps localize name/description; categories, `TBD/Free` placeholder prices, and dates use website dictionaries.
- Public downloads count per download; anonymous 1–5 ratings allow one row per IP/plugin, re-rating or `score=0` removal. Admin installs do not count.
- Private/self-hosted GitHub uses `NEXADMIN_MARKET_GITHUB_API` for the API root.

The website plugin owns language lists, dictionaries, per-language publishing, and docs/CMS boundaries. See region / languages in the [Configuration Reference](config.md) and “Website acceptance supplement” in [Monitoring & Multi-instance](monitoring-and-multi-instance.md).

## Reference: plugin lint checklist

`plugin lint` never executes plugin code and runs during install, packaging, and admin rebuild. It does not type-check TypeScript.

1. Valid SemVer; the Go entry has exactly one `plugin.Register(plugin.Plugin{Module: ...})` literal, and dynamic registration is rejected. If the legacy form fills ID/Name/Version/Edition, they must still match the manifest (string constants and `plugin.Free/Pro` are supported).
2. Entry `init` permits static registration only; global events/jobs are refused in favor of `d.PluginRuntime`.
3. Static `export const routes` path/perm matches menus. Hidden auxiliary routes need `hidden: true`, no menu, and plugin-owned permissions.
4. Mocks are optional but non-empty when present; zh/en key sets match and cover static `t(...)` / `i18nKey` and menu titles. Dynamic keys accept only fixed literal namespaces.
5. With migrations, mysql/mariadb/postgres filename sets match.
6. `common.*`, `dataTable.*`, and `localeForm.*` come from host locales.

Normal routes also need a frontend page at the same path. External menus have no route, so `<plugin-id>:<action>` in `perm` identifies ownership and applies the active-state filter. The ID must be valid; external links without a valid plugin namespace skip this step. Backend menu queries also enforce runtime availability to avoid disabled entries leading to 403.

## Reference: advanced extensions

### Tenant deletion protection

Implement `nexadmin/core/tenant.Provider`; enabled modules/plugins are collected at startup without scanning the database:

```go
func (*module) TenantTables() []tenant.Table {
    return []tenant.Table{{Name: "plg_cron_job", Column: "tenant_id"}}
}
```

Declare only real tenant-isolated business tables; soft-deleted rows also block deletion. Register pending jobs, retries, callbacks, foreign-key references, and other data still used after deletion.

Platform configuration and audit/usage/history tables may follow retention policies instead; disabled modules/plugins are excluded. The registry only answers whether deletion is allowed, never cascades, and must not become scattered hard-coded lists.

### Import Center sources

Implement `pkg/importspec.Provider`. The contract lives in a neutral package, so providers do not depend back on the imports plugin:

```go
func (m *module) ImportSources(db *gorm.DB) []importspec.Source {
    svc := NewService(db, zapLog{zap.NewNop()})
    return []importspec.Source{{
        Name: "crm_customers", Title: "Customer import", TitleKey: "imports.source.crm_customers.title",
        Columns: []importspec.Column{
            {Key: "name", Label: "Customer name", LabelKey: "imports.source.crm_customers.name", Required: true, Example: "Zhang San"},
        },
        Handler: func(ctx context.Context, row int, vals map[string]string) error { /* persist one row */ },
    }}
}
```

- Add `title` and one key per column under `imports.source.<source-name>` in `core/i18n/locales/zh-CN.yaml` and `en-US.yaml`, with identical paths:

```yaml
imports:
  source:
    crm_customers:
      title: Customer import
      name: Customer name
      phone: Phone
      remark: Remark
```

- `imports.source.<Source.Name>.title` backs `TitleKey`, and every `Column.Key` maps to its same-named `LabelKey`. Keep declarations aligned: `Source{Name: "crm_customers"}` ↔ `imports.source.crm_customers`, and `Column{Key: "name"}` ↔ `imports.source.crm_customers.name`. Column keys take no `title.` prefix. Mismatches do not error; they fall back to `Title` / `Label`. Empty `TitleKey` / `LabelKey` always use fallback copy; omit only for truly single-language sources.
- Per-row error copy (such as `dict_data.sort_invalid`) belongs in the same block. The `Handler` translates with `i18n.T(ctx, key)` instead of returning a bare key such as `crm.name_required` to the report.
- Collection happens at mount after `core.UnwrapModule`; duplicate names warn and skip, never panic. Built-in examples are `crm_customers` (`plugins/crm/import.go`) and `dict_data` (`modules/system/dict/importsource.go`).
- With `TitleKey` / `LabelKey`, names and headers follow request language, and parsing recognizes **every configured language's** headers. Add keys with each language.
- `Handler` processes one row; an error fails that row while others continue. Large files use a `context.Background()` goroutine, restoring tenant and language from the job row. Use the supplied `ctx`, never cache request state, and establish tenant context yourself for tenant persistence.
- Update-then-insert by business key so repeat imports do not duplicate rows.

## Reference: licensing and framework boundaries

- Domains: `domains` matches exactly or through `*.example.com`; the site uses `site.domain` / `site.domains` / `sso.issuer`, then first-request `Host`. `license.allow_dev_hosts` permits local development. A mismatch is `invalid` with 403; omitted `domains` means unbound.
- Expiry: no restart. `CheckEvery`, hourly by default, refreshes the page; every route entry also checks in real time.
- `requires_nexadmin`: checked at mount and CLI install. Failure prevents mounting and yields `invalid`. CLI may use `--allow-incompatible`; admin may not. Empty or unknown development versions pass; unparsable ranges fail.
- Revocation: no online lookup. The vendor uses `plugin revoke` or license-admin export to create signed `config/license-revoked.json`, distributed in upgrades. Matching serials become `revoked` with 403; file changes need no restart.
- Offline revocation is auxiliary: buyers can remove the list/check, and old licenses without serials cannot be individually revoked. Prefer short validity and renewal. For key compromise or wholesale invalidation, remove the public key from `config/license-keys.pub` or the built-in set; all its licenses fail.
- Multiple keys: built-in plus appended base64 keys, one per line with `#` comments. License `kid` selects a key; old licenses without it try all. Add the new key before rotation and remove the old key after expiry. The built-in key is for development and must be replaced before release; `nexadmin release check` blocks it.

## Reference: FAQ

**Can a plugin be frontend-only or backend-only?** Backend-only plugins may omit `web/` and fill `menus` as needed. Frontend-only packages are unsupported: missing `backend/` is rejected by both `plugin lint` and the installer. Use page overrides for frontend-only changes.

**Can a plugin change built-in features?** No. Request a framework extension point; never work around it by modifying core or framework.

**Will upgrades break plugins?** Plugins depend on public `core/` and `framework/` interfaces. Incompatible changes are flagged in upgrade notes and reflected in `requires_nexadmin`.

**How do I release a new version?** Bump `plugin.yaml` `version`, append migrations, run `plugin pack`, and resubmit. Released migrations never change. The vendor maintains `config/plugin-market.yaml`, read immediately by website and admin; customers install in one click, with pro availability gated at runtime.
