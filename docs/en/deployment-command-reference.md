---
title: Deployment Command Reference
summary: Task-based deployment for binaries, Docker, Compose, systemd, and Windows, plus lifecycle and plugin recovery.
---

# Deployment Command Reference

After reading this guide, you can deploy a single binary, Docker, Compose, systemd, or Windows setup and perform routine lifecycle and plugin-recovery tasks.

Start with the [Deployment & Operations Guide](deploy.md); see [Initialization & Migrations](initialization-and-migrations.md) and [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).

## Shortest path

1. Prepare runtime files, database, cache, and backup clients under [Prepare before deployment](#prepare-before-deployment).
2. Choose single binary, Docker, Compose, systemd, or Windows and follow its “Prerequisites → Steps.”
3. Initialize the empty database using [Initialization & Migrations](initialization-and-migrations.md).
4. Validate with `status`, `/healthz`, and `/admin/`; use lifecycle commands for daily operations and recovery commands for plugin failures.

## Prepare before deployment

1. Prepare `nexadmin-server`, `config/default.yaml`, and `migrations/` (including `framework/` and `business/`).
2. Include `plugins/<id>/plugin.yaml` and plugin migrations; prepare `data/licenses/<id>.lic` for Pro plugins.
3. Run commands from the project root. The wizard or runtime creates `config/config.yaml`, `data/`, and `logs/`.
4. Prepare the production database, shared Redis / Valkey, and database backup / restore clients.
5. Pin source, toolchain, image, and configuration versions, and retain the previous working artifacts.

Done when runtime files are complete, database and cache connections work, and backup clients are on PATH.

## Single binary (Linux / macOS)

### Prerequisites

- The project root contains `.nexadmin.manifest.json`, `web/`, `config/`, and `migrations/`.
- Go, Node, and npm are installed; repository build and release machines require Go ≥1.27.3.
- Initial `npm ci` needs network access. Release matching source and artifacts together.

### Steps

1. Build the binary with the embedded frontend:

   ```sh
   sh scripts/build.sh
   ```

2. Check the version:

   ```sh
   bin/nexadmin-server version
   ```

3. Place the binary, `config/default.yaml`, `migrations/`, and plugin files in one runtime directory.
4. Start `./nexadmin-server` in the foreground and open `/admin/`.

### Result

The artifact is `bin/nexadmin-server`. `-tags embedweb` lets one port serve `/api/v1`, `/healthz`, `/metrics`, and frontend pages.

### Rollback

Keep the previous binary and matching configuration, migrations, and plugin manifests. Restore that set and restart; do not combine a new binary with incompatible migrations.

## Docker

### Prerequisites

- Docker is available and the build context is the project root.
- Persistent directories or named volumes exist and are writable by the container user.

### Steps

1. Build and inspect the image:

   ```sh
   docker build -f deploy/Dockerfile -t nexadmin:latest .
   docker run --rm nexadmin:latest version
   ```

2. Mount `/app/config`, `/app/data`, and `/app/logs`; mount `/app/data/backup` when needed.
3. Set `NEXADMIN_BACKUP_DIR=/app/data/backup`; change the environment variable / Compose setting whenever the backup directory changes.
4. Expose port 8080 and use `http://127.0.0.1:8080/healthz` for container health checks.
5. Initialize with `docker run <image> init --config ...`, or follow the Compose steps.

### Result

The image runs as non-root user `nexadmin` (uid/gid 10001) with `/app` as its working directory. The entrypoint overwrites `/app/config/default.yaml` from `/app/defaults/default.yaml` and retains site `config/config.yaml`.

### Rollback

Keep and pin the previous working image tag. Restore that image without deleting data volumes or site configuration. Because image upgrades update defaults, check default-configuration compatibility during rollback.

## Docker Compose

### Prerequisites

- Set the required `POSTGRES_PASSWORD` in the project-root `.env`.
- Set a strong, required `VALKEY_PASSWORD` (compose refuses to start without it; no weak default is used); replace and pin sample image versions.
- Place `init.yaml` in the `nexadmin_config` volume at `/app/config/init.yaml` before startup.

### Steps

1. Inspect the expanded configuration:

   ```sh
   docker compose -f deploy/docker-compose.example.yml config
   ```

2. Build and start:

   ```sh
   docker compose -f deploy/docker-compose.example.yml up -d --build
   ```

3. Run non-interactive initialization:

   ```sh
   docker compose -f deploy/docker-compose.example.yml run --rm app init --config /app/config/init.yaml
   ```

4. Check `app`, `postgres`, and `valkey` health, then validate `/admin/`, backups, and restart behavior.

### Result

| Service | Image | Role |
| --- | --- | --- |
| `app` | This repository's `deploy/Dockerfile` | Single-process backend on `8080:8080`; waits for database and cache health |
| `postgres` | `postgres:16` | Primary database with `pg_isready` health check |
| `valkey` | `valkey/valkey:8` | Cache with AOF; password comes from `VALKEY_PASSWORD` |

Named volumes are `nexadmin_config`, `nexadmin_data`, `nexadmin_backup`, and `nexadmin_logs`. Containers do not expose the remote wizard.

The `app` environment variables are grouped as follows:

- Database: `NEXADMIN_DATABASE_TYPE=postgres`, `NEXADMIN_DATABASE_HOST=postgres`, `NEXADMIN_DATABASE_PORT=5432`, `NEXADMIN_DATABASE_USER=nexadmin`, `NEXADMIN_DATABASE_PASSWORD=${POSTGRES_PASSWORD}`, `NEXADMIN_DATABASE_NAME=nexadmin`.
- Cache: `NEXADMIN_CACHE_DRIVER=redis`, `NEXADMIN_CACHE_ADDR=valkey:6379`, `NEXADMIN_CACHE_PASSWORD`, matching valkey's `--requirepass`.
- Other: `NEXADMIN_APP_ENV=production`, `NEXADMIN_BACKUP_DIR=/app/data/backup`; set `NEXADMIN_SERVER_TRUSTED_PROXIES` behind a reverse proxy.

Volume mappings are `nexadmin_config` → `/app/config`, `nexadmin_data` → `/app/data`, `nexadmin_backup` → `/app/data/backup`, and `nexadmin_logs` → `/app/logs`.

### Rollback

Keep the previous Compose file, `.env`, and image tags; restore them and recreate services. Do not delete `nexadmin_config`, `nexadmin_data`, `nexadmin_backup`, or `nexadmin_logs`.

## systemd

### Prerequisites

- Place artifacts, default configuration, and migrations under `/opt/nexadmin`.
- Pre-create `/opt/nexadmin/backup`; otherwise the `ReadWritePaths` entry prevents startup.
- Install database clients on the host, for example `apt install mariadb-client postgresql-client`.

### Steps

1. Create the user and directories:

   ```sh
   useradd -r -s /usr/sbin/nologin nexadmin
   mkdir -p /opt/nexadmin/{bin,config,data,logs,backup}
   ```

2. Place `bin/nexadmin-server`, `config/default.yaml`, and `migrations/`, then set ownership:

   ```sh
   chown -R nexadmin:nexadmin /opt/nexadmin/{config,data,logs,backup}
   ```

3. Create the environment file required by the unit before starting it. Make it root-owned with mode 0600 and set values such as `NEXADMIN_APP_ENV=production` and `NEXADMIN_DATABASE_PASSWORD=...`:

   ```sh
   mkdir -p /etc/nexadmin
   chown root:root /etc/nexadmin
   chmod 0755 /etc/nexadmin
   install -o root -g root -m 0600 /dev/null /etc/nexadmin/nexadmin.env
   ```

   Edit `/etc/nexadmin/nexadmin.env` with real values; never commit or publish them.

4. Verify and start the unit:

   ```sh
   cp deploy/nexadmin.service /etc/systemd/system/
   systemd-analyze verify /etc/systemd/system/nexadmin.service
   systemctl daemon-reload
   systemctl enable --now nexadmin
   ```

5. Check `status`, logs, listening ports, and lifecycle behavior.

### Result

The unit uses `User/Group=nexadmin`, `WorkingDirectory=/opt/nexadmin`, `ExecStart=/opt/nexadmin/bin/nexadmin-server`, `Restart=on-failure`, `RestartSec=5`, and `LimitNOFILE=65536`. Only `config`, `data`, `logs`, and `backup` are writable.

### Rollback

Keep the previous binary, migrations, environment file, and unit file; restore them, reload systemd, and start. Whenever `backup.dir` changes, update `ReadWritePaths` to match.

## Windows

### Prerequisites

- Use the project root as the working directory.
- Go, Node, npm, and PowerShell are installed; `scripts/build.bat` reads the version from the manifest.

### Steps

1. Build:

   ```bat
   scripts\build.bat
   bin\nexadmin-server.exe version
   ```

2. Double-click `deploy/ctl.bat` for interactive startup; scripts / CI should invoke the binary or subcommands directly.
3. Run multiple foreground instances with a port override:

   ```bat
   set NEXADMIN_SERVER_PORT=18089 && bin\nexadmin-server.exe
   ```

4. If the launcher is outside the project root, first `cd /d` to the project root.
5. Validate `/admin/`, `status`, logs, and initialization state.

### Result

The artifact is `bin\nexadmin-server.exe`. Windows has no fork / daemon semantics; use `start` for background operation and `stop` to stop it.

### Rollback

Keep the previous exe and matching configuration, migrations, and plugin files; restore and restart them. A foreground process must be stopped with Ctrl+C in its original terminal; `stop` cannot replace that.

## Routine lifecycle and commands

### Start, stop, and status

1. Foreground: `./nexadmin-server`; Ctrl+C or SIGTERM exits gracefully after at most 10 seconds.
2. Background: `./nexadmin-server start`; logs append to `logs/nexadmin.out`, and the PID file is `data/run/nexadmin.pid`.
3. Status: `./nexadmin-server status`.
4. Stop: `./nexadmin-server stop`; it uses loopback `POST /api/v1/system/shutdown` with `X-Shutdown-Token`.
5. Restart: `./nexadmin-server restart`, equivalent to `stop` followed by `start`.

Done when `status` reports the expected state, the port is reachable, and logs show no startup errors.

### Backup, restore, and migrations

| Command | Purpose |
| --- | --- |
| `version` / `--version` | Print the version; `dev` without ldflags |
| `init --config <file>` | Non-interactive setup |
| `migrate ...` | Run migrations or inspect status; see [Initialization & Migrations](initialization-and-migrations.md) |
| `backup --output <new directory>` | Export a SQL bundle for the platform and all configured tenants |
| `restore-bundle --dir <directory> [--tenant <ID>] (--dry-run or --yes)` | Validate fully, then restore sequentially; service must be stopped and exactly one execution flag is required |
| `restore <file> [--yes] [--dry-run] [--sha256 <value>] [--platform-only]` | Restore one platform database; isolation mode requires explicit `--platform-only` |
| `reinit [--dry-run] [--platform-only]` | Destructive factory reset; isolation mode requires explicit `--platform-only` and still cleans shared resources |

Note: `restore`, actual `restore-bundle`, and `reinit` overwrite or delete data. Stop the service, validate backups, and follow [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).

### Result and rollback

- `start` waits up to 20 seconds for readiness; an already-running instance reports `already running (port N)`.
- `stop` waits up to 20 seconds. If the service runs without a PID file, it refuses and asks you to press Ctrl+C in the original terminal.
- Do not use `stop` for a process launched by another supervisor.
- A PID file pointing at an exited process can be deleted; logs are in `logs/nexadmin.out`.
- After rolling back configuration or the program, run `status`, then validate health, migration state, and login.

## Plugin recovery

### Prerequisites

- The service is stopped.
- You know how many unresolved transactions exist. Recovery commands acquire `.nexadmin-plugin.lock` and serialize with install, removal, and rebuild.

### Steps

1. List transactions:

   ```sh
   nexadmin-server recover-plugin-change --status
   ```

2. Automatically roll back when exactly one `prepared` / `activating` / `recovery_required` transaction is unresolved:

   ```sh
   nexadmin-server recover-plugin-change --rollback --yes
   ```

3. To accept the current sources and binary instead:

   ```sh
   nexadmin-server recover-plugin-change --accept-current --yes
   ```

4. Restart and check plugin routes, menus, and `/plugins/active`.

### Result

`--rollback --yes` selects automatically only for one unresolved transaction and refuses when several exist. With none unresolved, it selects the newest `ready`. `--accept-current --yes` first rolls back every unresolved transaction, then accepts current sources and binary outside the newest recovery point.

### Rollback and limits

- Databases, licenses, uploads, and user data are not rolled back automatically.
- Unresolved transactions block startup and new changes; complete recovery or accept the current version before restarting.
- The startup gate refuses non-canonical copies and old `.old` binaries.
- An old exe alone is not a complete recovery point; full recovery depends on transactions under `data/plugins/recovery/`.

## Interactive scripts

`deploy/` provides `ctl.sh` (Linux), `ctl.command` (macOS), `ctl.bat` (Windows), and matching `reinit.*`.

1. The `ctl.*` menu is `1 start  2 stop  3 restart  4 status`.
2. `reinit.*` runs `nexadmin-server reinit` directly, for example `deploy/reinit.sh --dry-run`.
3. `init`, `migrate`, `restore`, and `version` have no script entries; invoke the binary directly.

These are thin shells: they open a terminal when needed, find the binary in the script directory or its parent, and fall back to `go run ./cmd/server` when `go.mod` and `go` exist.

## Reference: implementation and boundaries

### Build artifacts and static resources

- `build.sh` reads `framework_version` from `.nexadmin.manifest.json`, then runs `npm ci`, `npm run build`, and `go build -trimpath -tags embedweb -ldflags "-s -w -X main.version=<version>" -o bin/nexadmin-server ./cmd/server`.
- `go.mod` declares `go 1.26.0`; the Dockerfile uses `node:22-alpine` and `golang:1.27.3-alpine`, with `alpine:3.20` as the runtime image.
- Frontend routes fall back to `index.html`; hashed `/assets/` use immutable caching, while `sw.js`, `manifest.webmanifest`, and `offline.html` are not cached.
- `go run` / `go build` without `embedweb` does not host the frontend and returns JSON 404 for unmatched paths.
- The runtime image includes `mariadb-client` and `postgresql16-client`; page backups, `reinit` backups, and `restore` depend on them.
- The `start` PID file is mode-0600 JSON containing pid, port, shutdown token, and start time; its log is also mode 0600.

### Development mode

- Backend: `go run ./cmd/server` (8080); `app.env=dev` logs to the console and allows any CORS origin.
- Frontend: `cd web && npm run dev` (5173), with `/api` proxied to `http://127.0.0.1:8080`.
- The admin SPA is fixed under `/admin`; open `http://localhost:5173/admin/`. `/` belongs to the website's direct pages.
- `web/.env.development` enables mocks only when `VITE_MOCK=true` and the value is exactly `'true'`; unset means off, and production `.env.production` is `false`. Use `VITE_MOCK=false npm run dev` for the real backend.

### Plugin loading and licensing

- Without `plugin.yaml`, a plugin is not mounted and startup stays silent; its root routes return 404.
- Empty license `domains` means unrestricted; a non-empty list checks the request Host. Before the first Host-bearing request is parsed, state is `pendingHost`; exercise domain-bound licenses under the real visitor domain.

### Unverified boundaries

- The Windows build and lifecycle have not been run and verified on Windows.
- Image builds, Compose volume permissions and runtime, systemd directive compatibility, and full initialization still need target-environment acceptance.
- `go:1.27.3-alpine` includes the standard-library GO-2026-6809 fix; base-image alignment does not mean the deployment path is accepted.
