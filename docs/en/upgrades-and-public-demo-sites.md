---
title: Upgrades & Public Demo Sites
summary: Complete a full framework-upgrade loop and operate an isolated public demo safely.
---

# Upgrades & Public Demo Sites

After reading this guide, you can upgrade through backup, shutdown, migration, build, startup, and acceptance, and operate a safe public demo site.

The full customization flow is in the [Customization Guide](dev-guide.md); migration details are in [Initialization & Migrations](initialization-and-migrations.md), and proxy security is in [Security & Reverse Proxy](security-and-reverse-proxy.md).

## Shortest path

1. Upgrade an existing service: follow [Framework upgrades](#framework-upgrades) through backup, shutdown, migration, build, startup, and acceptance.
2. Create a public demo: review scenarios, cost, and prohibitions under [Public demo sites](#public-demo-sites), then follow the isolated-deployment steps.

## Framework upgrades

### Pre-upgrade checks

1. Record the current version, deployment shape, database engine, and configuration / data-volume locations.
2. Protect local changes; do not use `--allow-dirty` as a substitute for protecting them.
3. Inspect the change list first:

   ```sh
   nexadmin upgrade --from <new-version source directory or zip> --dry-run
   ```

4. Review new migrations, license files, and default configuration. Dry-run only warns about a dirty workspace; a real upgrade refuses unless `--allow-dirty` is explicit.

Done when the change list is reviewed, local changes are protected or merged, and rollback artifacts are available.

### Back up and stop

1. Back up the database and separately back up keys, configuration, licenses, and uploads.
2. Export a platform-and-tenant bundle or confirm an existing backup is recoverable.
3. Stop the current service:

   ```sh
   nexadmin-server stop
   ```

4. For containers, record the current image tag and named volumes; for systemd, record the binary, environment file, and unit file.

Done when the service is stopped, backup and rollback files are complete, and the restore path is confirmed.

### Upgrade and migrate

1. Run the upgrade:

   ```sh
   nexadmin upgrade --from <new-version source directory or zip>
   ```

2. Update dependencies:

   ```sh
   go mod tidy && (cd web && npm install)
   ```

3. Inspect pending migrations:

   ```sh
   nexadmin-server migrate --dry-run
   ```

4. With `app.auto_migrate=false`, migrate before starting:

   ```sh
   nexadmin-server migrate
   ```

5. With `app.auto_migrate=true`, startup runs migrations in the next step; containers rebuild the image and follow the same rule.

Done when the upgrade succeeds, the pending list is reviewed, and migration status has no CHECKSUM mismatches.

> The upgrade transaction's `.nexadmin-recovery-*` directory is for **filesystem**
> recovery only: if a write-back fails and prints `recovery materials: <path>`, run
> `nexadmin upgrade recover <path>` to restore project files from `journal.json`
> (backup hashes are verified). **Database migrations are not rolled back by this
> command**; if migrations have already run, restore the database separately from
> your backup.

### Build, start, and accept

1. Build the production artifact:

   ```sh
   sh scripts/build.sh
   ```

2. Rebuild the container image; for systemd, replace the binary and migrations while retaining environment files and persistent directories.
3. Start the service: recreate `app` for containers, reload and start the unit for systemd, or use `start` for a single binary.
4. Run `nexadmin-server status`; check `/healthz`, startup logs, and migration status.
5. Open `/admin/` and validate login, key business functions, plugins, SSE, and uploads.
6. Validate HTTPS, real client IPs, backup, and restore before opening access.

Done when the new version allows login, migrations are complete, critical paths pass acceptance, and backups remain recoverable.

### Post-upgrade checks

- Automatic migration may log `N new menus added — assign them in Role Management`. New menus are visible only to the super admin until assigned to other roles.
- Factory data follows “insert by business key only when absent.” Changed factory data is not updated automatically; administrators must edit it in the admin UI.
- Check whether `config/license-revoked.json` and `config/license-keys.pub` were updated from the release package.
- Watch logs, metrics, cache, and disk for new errors.

## Public demo sites

### Suitable scenarios

Use a public demo for a website “Live demo” link, feature trials, or training. It must run on a separate instance and database with only seeded demo data.

### Cost and boundaries

- It needs independent compute, database, cache, backups, and domain / TLS resources.
- It needs daily off-peak resets, backup retention, logs and monitoring, and periodic rotation of the public demo password.
- Write protection blocks only `/api/v1` writes; it cannot prevent legitimate writes allowed to the `guest` role.
- Example deployments are not acceptance evidence; complete real-environment acceptance from the [Deployment & Operations Guide](deploy.md).

### Prohibitions

- Never connect to a production database or copy production data.
- Never configure real payment, SMS, OAuth, or other credentials; leave them empty or use sandboxes.
- Never publish the super-admin account or password.
- Never store real content in the demo; the entry must warn that data resets.

### First-deployment steps

1. Create an independent instance, database, and shared cache with demo data only.
2. Set the following in `config/config.yaml`:

   ```yaml
   demo.enabled: true
   ```

3. Confirm writes under `/api/v1` return 403, leaving only queries and login / refresh / logout.
4. Allow selected plugin callbacks through `demo.allow`; plugins can self-register through `Deps.DemoAllow`. Public website pages, including the contact form, are outside `/api/v1` and unaffected.
5. Create a minimal demo account with only `guest` or a similarly minimal role. Factory roles have no menu grants by default; select demo menus / button permissions under Role Management.
6. Put the public username and password in `demo.account` / `demo.password`; the login page displays and pre-fills them with a “Fill demo account” button.
7. Restart and verify the demo account can access only authorized features and cannot change its password or reach admin APIs.

### Scheduled reset and abuse prevention

1. Use cron to restore daily off-peak: a `mysqldump` snapshot plus `nexadmin-server restore`, or rebuild the container from the image.
2. Stop the service and validate backups before restore; see [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).
3. State at the demo entry: “Demo data resets daily — do not store real content.”
4. Login / captcha rate limits are enabled by default (`ratelimit`). A reverse proxy must set `server.trusted_proxies`, or every IP-based limit counts against the proxy.
5. Periodically change `demo.password` and restart. Write protection blocks visitor password changes, but operations should still rotate the public password.

## Reference: implementation and boundaries

### CLI and workspace rules

`nexadmin` means `go run ./cmd/nexadmin` or a separately built `cmd/nexadmin` CLI. Dry-run only lists changes; a real upgrade refuses a dirty workspace unless `--allow-dirty` is explicit.

### Containers and license files

- The container entrypoint overwrites the volume's `config/default.yaml` with the image copy and leaves `config/config.yaml` untouched.
- `config/license-revoked.json` and `config/license-keys.pub` are distributed by the vendor and overwritten as framework files.
- The revocation list has seq rollback protection: a correctly signed list whose seq is lower than the currently trusted version is ignored with a warning. Protection applies only while the process runs; after restart the disk file wins.
- If the upgrade package lacks either file, the existing file is retained, not moved into `.nexadmin-trash/`, and marked `K` in dry-run output.

### Factory data

When a release changes factory data, existing databases are not updated automatically. Administrators must review and edit it in the admin UI; do not put corrections into an executed migration.
