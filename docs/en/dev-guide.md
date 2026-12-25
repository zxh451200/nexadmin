---
title: Customization Guide
summary: Derive a working project, place files correctly, customize and verify against real APIs, then dry-run upgrades and restore safely.
---

# NexAdmin Customization Guide

Read this guide to derive and run a project, put files in the right places, complete common customizations and real-API acceptance, then perform dry-run upgrades and recovery safely.

## Shortest path

1. Prerequisites: work from the framework template root with Git, Go ≥ 1.27.3, and Node.js/npm.
2. Derive: run `go run ./cmd/nexadmin new myapp --out ../myapp --module example.com/myapp` and enter the generated project.
3. Run: build and initialize using the [Quickstart](quickstart.md), then generate a business-module skeleton.
4. Place files: inspect `.nexadmin.manifest.json`; write business code only in the user area and never edit the framework area.
5. Customize: choose configuration, an extension point, an event, a page override, or a replacement module from the tasks below.
6. Verify: disable mocks and test against the real backend and database, including APIs, permissions, and pages.
7. Upgrade: commit to Git, run `nexadmin upgrade --from <path> --dry-run`, review the plan, then upgrade.
8. Recover: back up keys and the database. To restore data, stop the service, run `nexadmin-server restore <backup-file> --dry-run`, then follow the [Backup & Restore guide](backup-restore-and-reinit.md).

```text
nexadmin new → develop (user area only) → git commit → nexadmin upgrade --dry-run → upgrade → build & real acceptance
```

This document changes with framework releases; do not hand-edit it. Keep business documentation elsewhere. Condensed AI-agent rules live in the project-root `AGENTS.md`; `CLAUDE.md` is a copy.

## Derive and run the project

1. Prerequisites: ensure the output path does not exist or can be safely created, and use your own module domain.
2. Action: run the derive command. Output contains framework source, empty `internal/modules`, `web/src/pages`, and `migrations/business`, plus `AGENTS.md` / `CLAUDE.md`.
3. Action: initialize using the [Quickstart](quickstart.md). Generate a business skeleton when needed:

```bash
go run ./cmd/nexadmin add module article --fields "title:string,status:dict(sys_status)"
```

4. Action: run the backend with `go run ./cmd/server`; run the frontend with `cd web && npm install && npm run dev` (mocks are off by default via `VITE_MOCK=false`). Use `npm run dev:mock` only for pure-frontend work with fake data.
5. Done: build, initialization, and login pass, and real APIs no longer use mocks.

## Where files belong

The project-root `.nexadmin.manifest.json` is authoritative, especially `framework_paths` / `user_paths`. There are **four ownership classes**, not three.

![Upgrade boundary: framework files are overwritten; user files are kept](/website-assets/docs/upgrade-boundary.en.svg)

| Class | Paths | On upgrade | What you may do |
| --- | --- | --- | --- |
| Framework area | `core/`, `modules/`, `pkg/`, `cmd/`, `flowlite/`, `web/src/framework/`, `migrations/framework/`, `docs/`, `deploy/`, `scripts/`, `config/default.yaml`, `config/license-keys.pub`, `config/license-revoked.json`, `.golangci.yml` | Overwritten. The vendor distributes the last two; if absent from the package, existing files are kept | **Do not edit.** Hand-edited files become `.bak` with a `WARN` |
| Merge area | `go.mod`, `go.sum`, `web/package.json` | Merged. Framework entries override matching ones; your additions remain | Add only exact-version dependencies; never change existing framework versions |
| Lock files | `web/package-lock.json` | Untouched | Run `go mod tidy` and `cd web && npm install` after upgrade to regenerate |
| User area | `internal/`, `plugins/`, `web/src/pages/`, `web/src/plugins/`, `web/src/locales/`, `web/src/theme.css`, `config/config.yaml`, `config/locales/`, `migrations/business/`, `data/` | Untouched | Business code, configuration, translations, and migrations |

These under `web/` also belong to the framework area and must not be edited: `src/App.tsx`, `src/main.tsx`, `src/index.css`, `src/lib/`, `src/vite-env.d.ts`, `public/`, `.env.production`, `.env.development`, `embed.go`, `embed_dev.go`, `vite.config.ts`, `postcss.config.js`, `scripts/`, `tsconfig.json`, `eslint.config.js`, and `index.html`.
`.github/`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `.gitignore`, `.dockerignore`, and `.dev-keys/` are user-area entries in the manifest; the manifest remains authoritative.

The revocation list and additional public keys are overwritten as framework files. Revocation-list seq rollback protection is **in-process only**: a correctly signed list whose seq is lower than the currently trusted version is ignored with a warning; after restart, the disk file wins.

If the upgrade package omits these files, existing files remain, are not moved to `.nexadmin-trash/`, and appear as `K` in the `--dry-run` plan.

Customization order: configuration → extension points → events/hooks → override pages or disable-and-replace modules → request a framework feature. Never hand-edit the framework area.

## Replace a built-in backend module

1. Choose: use this when replacing an entire built-in module and taking on future upgrade maintenance.
2. Prerequisites: the replacement has a different `Name()` and preserves the original routes and permissions.
3. Action: disable the original in `config/config.yaml` and register the replacement under `internal/modules/`.

```yaml
disabled_modules: [post]
```

```go
// internal/modules/mypost/module.go; built-in post routes are /posts with post:list etc.
func init() { core.RegisterBuiltin(module{}) }
func (module) Name() string { return "mypost" } // must not be "post"
func (module) Register(r *gin.RouterGroup, d *core.Deps) {
    r.GET("/posts", core.Perm("post:list"), list(d.DB))
}
```

4. Constraints: registering the same method+path in two modules makes Gin panic during route assembly, so disable the original first. A built-in/business name collision reports `core: duplicate module name`; a replacement named like the disabled module is disabled too.
5. Done: routes are unique, permissions remain compatible, and real role access works. The replacement no longer upgrades with the framework; existing menu rows remain and the frontend page must also be overridden.

## Override a built-in frontend page

1. Choose: use this to replace page presentation and interaction without replacing the backend module.
2. Prerequisites: confirm the target `path`; `pages` may override another owner.
3. Action: export the same `path` from `web/src/pages/<any-dir>/route.tsx`.

```tsx
// web/src/pages/my-user/route.tsx
import { lazy } from 'react'
import type { ModuleRoute } from '@/framework/router/types'

export const routes: ModuleRoute[] = [
  { path: 'system/user', component: lazy(() => import('./MyUserPage')), perm: 'user:list' },
]
```

4. Constraints: owner precedence is `framework` < `plugin` < `pages`, regardless of filename order. A plugin overriding a framework route or a same-owner duplicate, including two `pages` contributions, fails the build.
5. Done: run `cd web && npx tsc --noEmit`, then visit the real page to confirm the override.

Override rules live in `web/src/framework/router/merge.ts`, called by `discover.ts`. Overriding the whole page does not change sidebar data. Menu titles, icons, and order come from server-side `sys_menu` and belong in Menu Management. A route may declare `requiresPlugin: '<id>'`; a `pages` override does not inherit the previous plugin dependency, so declare it explicitly. The guard reads `requiresPlugin ?? plugin`.

Plugin activation has three states: `undefined` means not loaded and temporarily filters contributions; `null` means backend unavailable and retains them; an array filters by enabled IDs. `null` affects frontend degraded display only and never replaces backend authorization.

A pure configuration page may declare `settings` (`{ key, group, title, component }`) to become a System Settings section. Redirect the legacy path with `<Navigate>` to `/system/settings?tab=<key>`; see `plugins/ldap/route.tsx`. Same-owner sections with the same `key` keep the first and warn.

Posts are now the second Department Management tab and legacy `system/post` only redirects; the example uses the still-independent user page.

## Add translations and menus

### Translations

Adding a language works in two ways:

- **Hot online translation (no code edits, no rebuild, no restart)**: add the language in System Settings → Languages (`PUT /api/v1/languages`). Prefixes, `htmlLang`, RTL (`ar/he/fa/ur...`) are derived automatically and system-reserved prefixes (`api`, `admin`, `plugins`, etc.) are rejected. Public-site `/<prefix>` routes are dispatched dynamically at runtime, and switching the site's default language in website settings is hot too — **no restart required**. Then open Translation Editor (`i18n-editor`, now `edition: free`): it lists all compiled UI keys with live coverage, untranslated and draft counts. Click **AI translate missing** (backed by `POST /api/v1/ai/translate` once an AI gateway model is configured; placeholders and HTML tags are protected and machine output is re-checked for placeholder consistency, with retry for failed items) or **Prefill base text** (fills only empty slots without overwriting existing translations), review drafts, and click **Publish**. Published entries go live immediately via a per-tenant runtime overlay with version snapshots and rollback.
- **Static source bundles (shipped and built with the repo)**: put matching keys into `web/src/locales/zh-CN.json` and `en-US.json` (backend keys into `config/locales/<lang>.yaml`), or run `go run ./cmd/nexadmin i18n add <locale> [--translate]` (`--translate` uses `NEXADMIN_AI_BASE_URL` / `NEXADMIN_AI_MODEL` / `NEXADMIN_AI_API_KEY`). Note that **once the system is initialized, `languages` in `config.yaml` no longer drives the active list** — also add the language under System Settings → Languages.

Frontend merge order is `web/src/framework/**` → `web/src/plugins/**` → the rest (`web/src/locales`, `pages/**/locales`), with later values winning. `i18n/init.ts` controls the order explicitly.
Language bundles are lazy-loaded per language: the first screen loads only the current and default fallback languages before first render, and switching languages dynamically imports only that language's JSON. Missing keys fall back as `current language → default language → key`. Saving the language list invalidates the language-switcher cache immediately.

Run `go run ./cmd/nexadmin i18n check [--all] [--strict] [--gate]` to check per-language coverage, missing keys (CLDR plural categories for frontend JSON), placeholder consistency (`%s` argument order and `{name}` / `{{name}}` multisets), and leftover `_untranslated` markers. It is report-only by default (exit code 0). The framework CI runs `--strict` (non-zero on missing keys, placeholder mismatch, `_untranslated` leftovers, or parse warnings); projects allowing fallback dictionaries may use `--gate`. Never hardcode Chinese literals in custom business pages — keys outside `t()` cannot be translated online or statically.

After seeding, `sys_language` is authoritative; platform super admins maintain it in System Settings → Advanced → Languages, and YAML only seeds an empty table.

Source dictionaries and `docs/` Markdown require rebuilding and deployment; language lists, public-site language prefixes, and online translations update at runtime without restart.
Document paths use stable Code: Chinese source for `zh-CN`, `en/` for English, and the lowercase primary subtag for others, never the editable URL prefix. Use the website CMS for marketing rather than copying technical documents.
Backend `core/i18n.New` loads built-in dictionaries first, then overrides same-name keys from `config/locales/*.yaml`.

### Menus

1. Prerequisites: the business module is registered and generated, and its menu seed exists.
2. Action: seeds from `add module` fill missing entries at restart. Platform super admins rename, hide, and reorder built-in menus in Menu Management.
3. Done: the route exists, roles are granted access, and the sidebar entry is visible.

- General seeds insert missing business keys without overwriting custom values. Compatibility repairs may migrate old factory values; review menu/route compatibility before upgrading.
- **Never delete menus.** The menu table has no soft delete, so a hard-deleted entry returns at the next startup by business key. Disable or hide it instead.
- The sidebar only shows menus with frontend routes; hidden, disabled, and unpermitted nodes are absent (`buildMenuFromServer`). Plugin contributions also use the active-state filter.
- External-link menus have no frontend route. Ownership comes from the `<plugin-id>:<action>` permission namespace and uses the same filter; the prefix must be a valid plugin ID.

## Change theme, site, and configuration

### Theme and branding

1. Choose: change brand colors in `web/src/theme.css`; change site name and logo in admin settings.
2. Action: write only changed variables into `:root {}` in `theme.css`; `index.css` imports it last, overriding `framework/theme/tokens.css`. Put dark-theme variables in `.dark {}`.
3. Action: `siteName` and `logoUrl` live in the database; edit them in System Settings, not code.
4. Done: light/dark themes and site information display correctly.

```css
:root { --primary: 160 84% 39%; } /* --primary is an H S% L% triple in tokens.css */
```

### Configuration

1. Prerequisites: check the [Configuration Reference](config.md) for keys and Settings precedence.
2. Action: write only changes to `config/config.yaml`; **never edit `config/default.yaml`**.
3. Constraints: `core/config.Load` reads defaults, then `MergeInConfig` merges the user file; `NEXADMIN_*` variables have highest priority. Maps merge key by key; lists are replaced wholesale.
4. Done: restart, pass validation, and verify the target feature.

```yaml
ratelimit:
  login: { limit: 5, window: 1m }   # change only login rate limiting; keep other defaults
```

Write lists such as `disabled_modules` in full. `languages` must also be complete, but only seeds an empty language table; `sys_language` governs afterward.

## Verify against real APIs

1. Prerequisites: real database, cache, and required external services are available; test accounts and roles are ready.
2. Action: start the backend, run `npm run dev` (mock is already off by default), and make sure browser/network mocks are disabled.
3. Action: verify business CRUD, errors, list states, permission denial, and tenant isolation. For migrations, inspect tables and records on the real engine.
4. Action: run backend `go build ./... && go vet ./...`, frontend `cd web && npx tsc --noEmit`, and `cd web && npx eslint src`.
5. Done: handoff notes list actual APIs, databases, scenarios, passing results, and unverified scope. Builds and unit tests never replace real-environment acceptance.

## Dry-run the upgrade first

1. Prerequisites: commit business changes with `git commit`; obtain a `nexadmin release pack` artifact, new source directory, or zip.
2. Action: run `nexadmin upgrade --from <path> --dry-run` and review overwrites, merges, retained files, and `K` markers.
3. Action: confirm there are no unmigrated business changes, dependency conflicts, or unacceptable overwrite risks.
4. Action: remove `--dry-run` to upgrade, then run `go mod tidy` and `cd web && npm install`.
5. Action: rebuild and repeat real acceptance; inspect `*.bak` files and every `WARN`.
6. Done: the plan matches expectations, dependencies resolve, business flows pass, and no backup or warning is unresolved.

Use `git diff --stat` before and after to confirm only expected directories changed. Framework dependency entries win; use exact versions for your own dependencies and avoid duplicating framework entries.

## Recover and troubleshoot after upgrade

1. Choose: identify whether the issue is source overwrite, dependencies, menu permissions, migration validation, or data recovery.
2. Action: for source issues, compare `.bak`, move changes into the user area, then delete `.bak`; never copy old content back into framework files.
3. Action: before data recovery, stop the service and prepare the database backup, `.sha256`, and `data/secret.key` / `NEXADMIN_SECRET_KEY`. Database backups exclude keys, configuration, licenses, and uploads.
4. Action: run `nexadmin-server restore <backup-file> --dry-run`; perform the real restore using [Backup, Restore & Factory Reset](backup-restore-and-reinit.md), then re-verify.
5. Done: version, dependencies, menus, permissions, migrations, and business APIs work again; retain audit records.

| Scenario | Symptom | Fix |
| --- | --- | --- |
| Framework file edited | `WARN: hand-edited`, old content in `<file>.bak` | Compare and move the change to the user area, then delete `.bak`; never restore it into framework files |
| Dependency conflict | Versions differ or stray entries remain | Framework entries win; re-add your own; run `go mod tidy` and `npm install` |
| Menus and permissions | New menu only for super admins; deleted built-in menu returns | Grant roles in Role Management; hide/disable built-in menus instead of deleting |
| Migration checksum mismatch | Startup refuses an executed migration whose content changed | Restore the file and put the change in the next numbered SQL. `--mark-applied` only marks an on-disk file with no version record and matching checksum; an existing mismatched record is refused. Before manual repair, run `migrate --status`, use a controlled process, and retain an audit record |
| Module name collision | `core: duplicate module name "xxx"` | Rename business `Name()`, permission prefix, and table prefix; plugin tables use `plg_<id>_`, business tables `biz_` |
| Business table collision | Uses `sys_` / `plg_` | Always prefix business tables with `biz_` |
| Build fails after deleting the example | Dangling import in `internal/modules/modules.go` | Remove `_ ".../internal/modules/example"` with the directory |

## Reference: backend extension points

| Need | Approach | Boundary |
| --- | --- | --- |
| Event subscription | In module `Register`, use `event.Subscribe(event.SubscriberFunc(func(e event.Event){ if e.Name == event.UserCreated { ... } }))` | Handlers run serially on a dispatch goroutine and must be fast; a full queue drops events |
| Async jobs | `job.Register("report.export", handler)`; submit with `job.Default().Submit(ctx, job.Submit{Type: ..., Owner: uid})` | Re-registering a type replaces its handler |
| Operation logs | Attach `d.OperLogMiddleware("article", "create")` from `core.Deps` to write routes | No dependency on the built-in log module; nothing is recorded if the provider is unregistered/disabled. Check registration order and actual records |
| Permission points | `core.Perm("article:list")`, prefixed by your module | Super admins receive new points by default; assign others in Role Management |
| Rate limiting | `middleware.RateLimit(d.Cache, d.Log, "my-scope", middleware.ByUser(), 60, time.Minute)` | 429 on exceed; passes through on cache failure |
| Responses and errors | `response.OK / Page / Fail`; `response.BadRequest("biz.title_empty")`, with copy in `config/locales/<lang>.yaml` | Missing keys are returned verbatim |
| Data scope / role assignment | Import `nexadmin/core/datascope` (query clipping, `Resolve`) and `nexadmin/core/roleassign` (three checks) | See `modules/notice/scope.go` and `modules/system/user/roleguard.go` |
| Tenant resolver / domain mapping / login provider | Return `core.WithTenantResolver(...)` etc. from `Options()` in user-area `internal/boot/boot.go` | `cmd/server/main.go` appends them; no main.go edit |
| Custom login | Implement `auth.Provider` in a module | Core collects automatically; the first wins |
| Tenant deletion protection | Implement `core/tenant.Provider` with `TenantTables() []tenant.Table` | Collected at startup without schema scans or cascades; audit/usage/history tables may follow retention policy |
| Import Center sources | Implement `importspec.Provider` from `nexadmin/pkg/importspec`, returning `ImportSources(db *gorm.DB) []importspec.Source` | Collected automatically; no Import Center edits or separate registration. Call `imports.RegisterSource` in `Register` only when runtime conditions decide availability |

The import contract lives in a neutral package, so providers do not depend back on Import Center. The plugin handles parsing, templates, ledgers, and error reports; `Handler` persists each row: blank `Required` values fail the row, and returned errors enter the report.

`TitleKey` / `LabelKey` render titles and headers in the request language, and parsing recognizes every configured language's headers.
Translation keys live under `imports.source.<source-name>` in `core/i18n/locales/<lang>.yaml` (`title` plus one key per column, synchronized in zh/en); missing keys fall back to `Title` / `Label`. Examples are `plugins/crm/import.go` and `modules/system/dict/importsource.go`.
Large files run asynchronously on `context.Background()`, so **request-level tenant context is unavailable**; tenant-table persistence must establish tenant context itself. Real integration is still required before release.

## Reference: code quality gates

| Gate | Command | What fails it |
| --- | --- | --- |
| Go static analysis | `golangci-lint run ./...` (run again inside `flowlite/`; config `.golangci.yml` is a framework file) | `govet`, `ineffassign`, `staticcheck` SA checks (including SA1019 deprecated APIs), `errcheck` (unchecked error returns, excluding conventionally ignored `fmt.Fprint*` and `Close` calls), and `unused` (dead code). Style suggestions (QF/ST/S1) do not fail the gate |
| Frontend/backend contract | `go run ./scripts/contract_check` | Non-empty A (frontend calls a route the backend does not register), E (error key missing from a locale bundle), or F (hard-coded Chinese in an HTTP response) exits with code 1; `--warn-only` downgrades temporarily |
| Copy i18n | `go run ./cmd/nexadmin i18n check --strict` | Missing keys, placeholder mismatches, or `_untranslated` markers in frontend/backend bundles |
| Frontend rules | `cd web && npm run lint` | `error` level rules: semantic color tokens, framework component imports, `no-explicit-any` |

**Backend i18n boundary**:

- **Text that reaches an HTTP response** must use an i18n key: `response.BadRequest("module.reason")`, with the key present in both `core/i18n/locales/{zh-CN,en-US}.yaml`. F-class checks catch `response.*("Chinese text")`, `.WithMsg("...")`, and `i18n.NewDetail("...")` with literal Chinese.
- **Validation details embedded into a parent message** (for example, a rule expression compile error) should be returned by the lower layer as `i18n.NewDetail("key", args...)` (`core/i18n.DetailError`), and passed by the caller as the error value itself — `response.BadRequest("role.scope_rule_invalid", err)`, **not** `err.Error()`. Passing `err.Error()` renders the detail in the default language (Chinese) inside an English sentence. `i18n.T` resolves arguments that implement `I18n()` recursively in the request language. Reference implementation: `core/datascope/expr.go` (keeps `ErrBadExpr` for `errors.Is`).
- **Chinese in CLI output, startup logs, and internal diagnostic logs is intentional** (developer/operator console output), as is data text (pinyin tables, administrative region names, `mock:` debug hints of the mock payment channel). Do not force keys onto these.

## Reference: frontend rules and dashboard cards

`web/eslint.config.js` ships with the project. `npx eslint src` applies to `src/pages/**` and `src/framework/modules/**`: direct imports from `@/framework/ui/table|dialog|sheet|drawer`, hex colors, classes such as `bg-blue-500`, and `no-explicit-any` are all `error` and fail `npm run lint`; `web/src/plugins/**` is outside the direct-primitive rule.

Put `cards.tsx` in a module directory exporting `cards: DashboardCard[]`; the dashboard discovers it automatically, **without editing the framework dashboard**. Discovery covers `web/src/framework/modules/*/cards.tsx`, `web/src/plugins/*/cards.tsx`, and `web/src/pages/**/cards.tsx`; missing or empty directories are fine. Derived projects use `web/src/pages/<module>/cards.tsx`.

```tsx
import { lazy } from 'react'
import type { DashboardCard } from '@/framework/modules/dashboard/types'

export const cards: DashboardCard[] = [
  {
    id: 'my-order-today', // globally unique; suggested "module-meaning"
    title: 'myOrder.card.today', // i18n key, also shown in Edit Layout
    perm: 'myOrder:list', // without a permission, visible to every logged-in user
    size: 'sm',
    order: 300,
    component: lazy(() => import('./TodayOrdersCard')), // fetches its own data (react-query)
  },
]
```

- Fields: `id` is at most 64 characters, only `[a-z0-9-_.]`, starting with a letter/digit; invalid cards are ignored. `title` is an i18n key; `perm?`; `size` is `sm`/`md`/`lg`/`full`, occupying 1/4, 1/2, 3/4, or a full row from desktop md, and always full width on mobile; `order?` sorts smaller first and unset after set; `component` should use `React.lazy`; `defaultHidden?` starts hidden.
- Overrides: for the same `id`, owner precedence is framework < plugins < user pages. Declare a built-in ID such as `dashboard-stats` in `pages` to replace it. Same-owner duplicates keep the first and warn; see `web/src/framework/modules/dashboard/merge-cards.ts`.
- Permissions: `checkPerm` filters cards consistently with routes; unauthorized cards neither display nor appear in Edit Layout.
- Layout: users drag, move, and hide cards. Layouts save per user through `GET/PUT/DELETE /dashboard/layout`, table `sys_dashboard_layout`, own rows only. `mergeLayout` (`dashboard/layout.ts`) keeps saved order for surviving IDs, drops gone IDs, appends new IDs and sorts by `order`, and initially hides `defaultHidden` cards. The server does not validate ID existence.
- Declare plugin dependencies with `requiresPlugin`, using the same active-state filter as routes.
- This release has no free placement or resizing; `add module` does not generate `cards.tsx`, so write it manually. Verify pages and card data against real APIs.

## Reference: using AI agents

1. Give the agent the project-root `AGENTS.md` (Claude Code reads the identical `CLAUDE.md`). Before development, have it read `.nexadmin.manifest.json` and "Reference: backend extension points."
2. When dispatching sub-agents, place the fixed prefix from `AGENTS.md` §9 verbatim at the start of every task prompt; sub-agents lack the main-session context.
3. Require the agent to stop and report when "the framework lacks a capability" instead of editing the framework area.
4. At task end, run `go build ./... && go vet ./...` and `cd web && npx tsc --noEmit`.
5. Use `git diff --stat` before and after upgrades to confirm only expected directories changed.

Fixed prefix (identical to `AGENTS.md` §9):

```text
You are working in a NexAdmin derived project. Directory ownership: framework area (core/ modules/ pkg/ cmd/ flowlite/ web/src/framework/ migrations/framework/ docs/ deploy/ config/default.yaml) must never be modified;
go.mod, go.sum, web/package.json may only gain your own dependencies (exact versions), never change existing entries; all other code goes only into internal/, web/src/pages/, web/src/locales/, web/src/theme.css, config/config.yaml, migrations/business/.
When the framework lacks a capability, stop and report the gap — do not hand-edit the framework area. Backend modules run core.RegisterBuiltin in their package init(), never touch main.go; business tables are prefixed biz_, migrations are append-only; only use the nexadmin commands listed in AGENTS.md.
Frontend: build on the framework page shells (AppLayout/DataTable/FormLayout/ResponsiveDialog), mobile first; use semantic color tokens only; use logical classes (ms-/me-/ps-/pe-/text-start) for direction; copy goes into both web/src/locales zh-CN and en-US; multilingual business content uses web/src/framework/components/i18n (table-wide language switching + per-language publishing), never cloned per-language fields; mocks are optional, but API integration must be verified with mocks disabled against the real backend and the scope/results documented at handoff. Dialogs: entity create/edit and configuration forms use `ResponsiveDialog side="right"` with single-column `FormGrid` (default cols=1; never explicit 2/3 or bare `grid-cols-2`); confirmations, read-only details, selectors and short login/account-security flows stay centered by default; all become bottom drawers on mobile.
Definition of done: go build ./..., go vet ./..., cd web && npx tsc --noEmit pass; the report lists added/changed files.
```
