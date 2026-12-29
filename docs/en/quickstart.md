---
title: Quickstart
summary: Prepare, derive and initialize a project, verify sign-in, connect real APIs, add plugins on demand, and prepare for release.
---

# NexAdmin Quickstart

Follow these steps to get your own project, a local admin console, verified real APIs, and an on-demand plugin.

**Start business development in a derived project, not in the framework template.** Run every command except the first from the derived project root.

## Take the shortest path

1. **Prepare**: install Go and Node/npm, and prepare an empty database.
2. **Derive**: generate your project from the template and enter its directory.
3. **Initialize**: build and start the server, then open the local setup wizard.
4. **Verify sign-in**: sign in with the super admin you created and check the dashboard, users and roles.
5. **Connect real APIs**: turn off mocks so the frontend uses the real backend and database.
6. **Add plugins on demand**: install what you need; pro plugins also need a licence.
7. **Release**: validate migrations, backup/restore, permissions, tenants and external integrations in the real environment.

Each step has a completion check below.

![Four first steps: derive, build, initialize and sign in](/website-assets/docs/quickstart-flow.en.svg)

## Prepare the environment

1. Install **Go 1.27.3+, Node 22 and npm**.
2. Prepare a reachable **empty MySQL / MariaDB / PostgreSQL database**. Setup creates tables and seed data, so do not point it at an existing business database.
3. Make sure you have network access to install dependencies the first time.

**Done when:** development commands run, database credentials work, and the database has no business tables you need to keep.

## Derive your project

1. Run this command from the framework template root. The example works on Linux / macOS / Git Bash:

   ```bash
   go run ./cmd/nexadmin new myapp --out ../myapp --module example.com/myapp
   cd ../myapp
   ```

2. Replace the project name, output directory and Go module path with your own.
3. Choose any plugins you need, then read the generated `AGENTS.md` and `.nexadmin.manifest.json`.

**Done when:** the destination has been generated and you are in the derived project root. The destination must be absent or empty and outside the template directory.

By default the command neither initializes Git nor commits, and includes only `totp` (two-factor authentication, a sign-in security baseline). Add `--without-totp` if you do not need MFA.

Put business backend code in `internal/`, pages in `web/src/pages/`, migrations in `migrations/business/`, and config overrides in `config/config.yaml`. See the [Customization Guide](dev-guide.md) for upgrade boundaries.

## Build and initialize

1. Build and start from the derived project root:

   ```bash
   sh scripts/build.sh
   ./bin/nexadmin-server start
   ```

   In a native Windows terminal use these commands; they are not Bash syntax:

   ```bat
   scripts\build.bat
   bin\nexadmin-server.exe start
   ```

2. Open `http://localhost:8080/admin/setup`. Use the actual configured port shown at startup.
3. Complete **Environment → Database → Cache → Administrator & Site → Optional Settings → Execute**.
4. Enter and test the real database connection. Memory cache suits a single-instance trial; multiple instances require shared Redis / Valkey.
5. Create your own super-admin account and a strong password. **There is no universal default login password.**
6. Leave optional services such as S3 and AI empty for now; unconfigured integrations are not verified integrations.
7. Confirm execution to write configuration, migrations, seed data, the administrator and the initialization marker.

**Done when:** the wizard reports completion, the initialization marker has been written, and the sign-in page opens.

> **Warning:**
> Setup allows direct local access only by default; proxy forwarding does not count as local. Remote setup requires explicit permission and a one-time console token. You can also use `init --config` as described in the [Deployment Guide](deploy.md). Do not expose an uninitialized service publicly for convenience.

## Verify sign-in

1. Open `/admin/login` and sign in with the super admin you just created.
2. Confirm that the dashboard shows statistics for the current tenant.
3. Open Users and Roles and confirm that the pages and menus work.
4. Use a non-super-admin account to call a platform-global administration API directly and confirm that access is rejected.

**Done when:** the super admin can see the dashboard, users and roles, and non-super-admins cannot bypass hidden menus to call platform APIs.

Setup writes no demo data by default; sample data is added only when you select “Import demo data” or set `optional.demoData=true`. Keep it out of production. Site settings, languages, global menus, plugin installation and licensing, backups, tenants and packages are platform-global administration. Reserve them for platform super admins and do not grant them to ordinary tenant roles.

## Develop against real APIs

1. Stop the server started above to avoid a port conflict:

   ```bash
   ./bin/nexadmin-server stop
   go run ./cmd/server
   ```

2. In another terminal at the same project root, disable mocks and start the frontend:

   ```bash
   VITE_MOCK=false npm --prefix web run dev
   ```

   In PowerShell use `$env:VITE_MOCK='false'; npm --prefix web run dev`.

3. Open `http://localhost:5173/admin/`. Vite proxies `/api` to port 8080, so this uses the real database and your setup account.
4. Generate a business module skeleton, then implement its logic:

   ```bash
   go run ./cmd/nexadmin add module article --fields "title:string,status:dict(sys_status)"
   ```

5. Restart the development backend after adding a module and handle new migrations according to your migration policy.
6. Run the development checks:

   ```bash
   go build ./... && go vet ./... && go test ./...
   (cd web && npx tsc --noEmit && npx eslint src)
   ```

**Done when:** pages read data through real APIs, new operations reach the real database, permissions behave as expected, and the checks pass.

Both the template and a default derived project set `VITE_MOCK=false` in `web/.env.development`. Plain `npm --prefix web run dev` uses the real backend and database; for frontend-first work use `npm --prefix web run dev:mock` (reads `web/.env.mock`). Only the explicit value `true` enables mocks.

Production `.env.production` is `false`; do not override it to `true` while building. Real-API development does not require editing the framework-owned `.env.development`.

## Install and use plugins on demand

![Plugin lifecycle: free plugins work after installation, pro plugins need a licence, and root-router plugins need a restart](/website-assets/docs/plugin-lifecycle.en.svg)

### Free plugins

General-purpose features such as scheduled jobs, code generation and the import center need no licence file. Use scheduled jobs to try the flow.

1. Install from the CLI. First place `cron.zip` in the project root, from a release package or the repository:

   ```bash
   ./bin/nexadmin-server stop
   go run ./cmd/nexadmin plugin install ./cron.zip
   sh scripts/build.sh
   ./bin/nexadmin-server start
   ```

2. Alternatively, while running development mode (`go run ./cmd/server`), open `http://localhost:8080/admin/system/plugin` → Marketplace.
3. Find the Scheduled Jobs card marked Free, click Install and wait for progress to finish.
4. Refresh the page and confirm that it is Active.
5. Verify: cron shows `active` on the plugin page; `/admin/plugins/cron/jobs` lets you create a task for five minutes later; and `logs/nexadmin.out` contains the scheduler startup line.

**Done when:** the status is `active`, the task runs when due, and the scheduler log appears.

> **Note:**
> The master and official release packages contain no plugin source code; `nexadmin new` includes the `totp` security baseline by default (disable with `--without-totp`), and other plugins are installed on demand. `ldap` verifies the password, while `totp` asks for a dynamic code after sign-in, so they do not conflict.
>
> But **do not enable both an `ldap` source and an `identity` directory source**: both register external authenticators, only one takes effect, and "configured but silent" is the hardest failure to diagnose.

### Pro plugins

Workflow, data audit, the payment hub and similar capabilities need a separate licence.

1. Request a `.lic` file from the vendor.
2. Compile the source into the project by following the free-plugin installation steps.
3. Open Plugin Management, select the plugin and paste the licence contents.
4. When asked to restart, run `./bin/nexadmin-server restart`.
5. Reopen the plugin feature and confirm its menus, APIs and licence status.

**Done when:** the licence is valid, the feature is available, and its actual APIs succeed.

> **Warning:**
> A licence only activates a plugin **already compiled into the binary**. It fails if the served domain differs from the licensed one, the licence expires, or the `requires_nexadmin` range does not match; expiry disables the plugin automatically. `needRestart=true` means the plugin extends root routes or startup-time authentication and cannot be fully enabled without a restart.

## Manage licences, disabling and service lifecycle

1. Free plugins need no `.lic`. A platform super admin imports a pro licence in Plugin Management; the file is stored at `data/licenses/<id>.lic`.
2. To disable a plugin temporarily, add its ID to the **complete** `disabled_plugins` list in user configuration `config/config.yaml`, then restart.
3. To restore it, remove the ID and restart again.
4. To remove source code, use `plugin remove <id>`, then rebuild and restart. Database tables and licence files remain.
5. Manage the service with:

   ```bash
   ./bin/nexadmin-server status
   ./bin/nexadmin-server stop
   ./bin/nexadmin-server start
   ./bin/nexadmin-server restart
   ```

**Done when:** `status` shows the expected state and the target plugin is enabled or disabled as intended.

> **Warning:**
> Do not use the table-dropping `--purge` option as ordinary disabling. `--purge` also removes plugin tables and migration records, so **stop the service and back up the database first**.

These commands manage processes launched by `start`. Stop foreground `go run` with Ctrl+C, and manage systemd / containers through their supervisors. On Windows use `bin\nexadmin-server.exe`.

## Validate before release

1. Follow the [Deployment Guide](deploy.md) to run migrations against the real database and validate backup and restore.
2. Remove demo data and verify permissions and tenant isolation.
3. Test the S3, AI, SMS, payment and other integrations you actually use.
4. Start with your chosen deployment method and verify sign-in, real APIs, plugins and critical business flows.
5. Rebuild and redeploy so changes under `docs/` appear on the website.

**Done when:** critical flows pass in the real environment, backups restore, non-super-admin API calls are rejected, and tenants cannot cross boundaries. Builds and unit tests do not replace these checks.

See [Features & Permissions](features.md) for APIs and permissions, and the [Plugin Development Guide](plugin-dev.md) for package structure. Put product descriptions, news and marketing content in the website CMS rather than maintaining a second copy of technical text. The website plugin is not installed by default in derived projects.

## Reference: implementation and boundaries

### Derivation options and directories

| Option | Result |
| --- | --- |
| Default | `totp` only |
| `--plugins cron,codegen` | Named plugins and their `web/src/plugins/<id>` trees are copied and registered in `plugins/plugins.go`; an ID missing from the template fails |
| `--plugins basic` | Every free plugin, usable without a licence |
| `--plugins standard` | basic plus the report / audit / security pro plugins, compiled in and activated by a licence |
| `--with-plugins` | Every plugin in the template; use only for a straight copy |

### Build and startup boundaries

- `scripts/build.sh` runs `npm ci`, builds the frontend, then compiles with `-tags embedweb` into `bin/nexadmin-server`; rebuilding takes about 30 seconds.
- Start from the project root, not inside `bin/`, because configuration, migrations, plugin manifests and data paths depend on it.
- `go run ./cmd/server` does not embed the admin SPA and cannot serve the setup wizard on port 8080 by itself.

### Licence rules

| Situation | What to do |
| --- | --- |
| Asked to restart | Root routes and startup-time authentication load only when the service starts; other plugins activate when the licence is imported |
| Free or paid? | Marketplace cards mark free plugins as Free; pro plugins show a price or TBD |
| Change domain | Licences bind a customer name and domain and are not normally transferable; ask the vendor to reissue |
| Evaluate a pro plugin | There is no automatic trial; ask the vendor for a temporary licence |

Domain binding, expiry and the `requires_nexadmin` range must all match, and not every plugin can be hot-activated. Free / pro is a runtime classification, not a legal licence grant; pricing, refunds and IP terms are not defined here.

### Documentation and languages

- The single source of truth for technical documentation is this repository's `docs/`, including `docs/en/`. The website renders embedded Markdown, so edits require rebuilding and redeploying.
- Languages come from `sys_language`. Source dictionaries and Markdown require rebuilds; changes to the language set or URL route prefixes require a restart.
- Documents follow stable language Code: `zh-CN` uses Chinese source files, English uses `en/`, and other languages use the lowercase primary subtag rather than an editable URL prefix.
