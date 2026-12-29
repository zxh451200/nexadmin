---
title: Plugins and licensing
summary: Install, license, toggle, and remove plugins by task, with free/pro rules, validation, and the plugin inventory.
---

# Plugins and licensing

After reading this document, you can install, license, toggle, and remove a plugin, and you will know which data is deleted.

## What do I want to do?

| Task | Jump to |
| --- | --- |
| Install a plugin | [Install a plugin](#install-a-plugin) |
| Import a licence | [Import a licence](#import-a-licence) |
| Enable or disable a plugin | [Toggle a plugin](#toggle-a-plugin) |
| Remove a plugin or its data | [Check before removal](#check-before-removal) |
| Look up commands, versions or validation rules | [Reference](#reference) |

## Install a plugin

Plugins ship as **source packages**, not shared libraries. Installing means placing the source in `plugins/<id>` and rebuilding — there is no hot-plugging.

1. **Entry**: find the target plugin on the plugin page, or prepare the plugin zip supplied by the vendor.
2. **Action**: run `nexadmin plugin install <zip>`. It unpacks into the source tree and registers the import in `plugins/plugins.go`.
3. **Done when**: rebuild and restart; the source is now in the binary and `nexadmin plugin list` lists the plugin. Free plugins can be enabled directly; pro plugins also need a licence.

> **Note:**
> Rebuild and restart after every install or removal so the change reaches the binary.

## Import a licence

### Check the edition and licence file

| Edition | Declared as | Licence file |
| --- | --- | --- |
| `free` | `Edition: Free` in the plugin struct | not needed |
| `pro` | `Edition: Pro` in the plugin struct | required at `data/licenses/<id>.lic` |

A licence is an ed25519-signed offline file. Its payload carries the plugin ID, customer name, issue and expiry dates, and optionally a bound domain.

### Import and check the result

1. **Entry**: open the target plugin on the plugin page and choose licence import.
2. **Action**: select `data/licenses/<id>.lic` and submit it.
3. **Done when**: validation passes and the routes and menu entries are mounted. If the response carries `needRestart`, restart as instructed.

Each plugin is validated at startup. Domain binding, expiry and the `requires_nexadmin` version range must all hold. A missing, expired or tampered licence prevents mounting, and the plugin page shows the reason.

Importing a licence only tries to activate a plugin **already compiled into the binary**. If the source was never installed, no licence makes it appear.

## Toggle a plugin

1. **Entry**: open the plugin page and find the target plugin card.
2. **Action**: use the card switch, backed by `POST /plugins/<id>/enabled`.
3. **Done when**: disabling takes effect immediately. The plugin's routes return 403 with the reason, its sidebar entries disappear, and `GET /plugins/active` stops listing it.

The disabled list is stored per node at `data/licenses/disabled.json`. Each node in a multi-node deployment has its own copy and must be checked separately.

> **Note:**
> Disabling never touches the database; plugin tables and rows remain.

## Check before removal

1. **Confirm the impact**: removal deletes the source and registration import, but keeps database tables and the licence file.
2. **Decide whether to clear data**: consider `--purge` only after confirming the plugin data is no longer needed.
3. **Remove**: run `nexadmin plugin remove <id>`, then rebuild and restart.
4. **Done when**: the plugin no longer appears in `nexadmin plugin list`; without `--purge`, its tables and licence file remain.

> **Warning:**
> Stop the service and back up before using `--purge`. It drops the plugin's tables together with its migration records and cannot be undone.

## Reference

### Commands

| Command | Purpose |
| --- | --- |
| `nexadmin plugin list` | List installed plugins and licence state |
| `nexadmin plugin install <zip>` | Unpack into the source tree and register in `plugins/plugins.go` |
| `nexadmin plugin remove <id>` | Drop source and registration (tables and licence stay) |
| `nexadmin plugin keygen` / `sign` / `revoke` | Issue and revoke licences (vendor side) |

### Plugin inventory

The master and release packages contain no plugin source; the inventory below is kept in sync with `config/plugin-market.yaml`.

#### Free plugins

| ID | Name | Version |
| --- | --- | --- |
| `backup` | Data backup | 1.0.0 |
| `codegen` | Code generator | 1.4.0 |
| `crm` | Customer master data | 0.1.0 |
| `cron` | Scheduled jobs | 1.0.0 |
| `i18n-editor` | Inline translation editor | 1.1.0 |
| `imports` | Import center | 0.1.0 |
| `kb` | Knowledge base | 0.1.0 |
| `ldap` | LDAP/AD sign-in | 0.1.1 |
| `maps` | Map services | 0.1.0 |
| `monitor` | Operations monitor | 1.0.1 |
| `realname` | ID verification | 0.1.0 |
| `sendlog` | Delivery log | 1.0.0 |
| `sso` | OIDC provider | 1.0.0 |
| `tenant` | Tenants & plans | 1.2.0 |
| `totp` | Two-factor authentication | 0.1.0 |
| `website` | Company website | 0.6.1 |
| `website-theme-auvex` | AUVEX CNC website theme | 1.0.0 |
| `website-theme-solaris` | SOLARIS energy storage website theme | 1.0.0 |
| `website-theme-torkon` | TORKON industrial tools website theme | 1.0.0 |

#### Pro plugins

| ID | Name | Version |
| --- | --- | --- |
| `aigateway` | AI gateway | 0.1.0 |
| `assistant` | AI assistant | 1.1.0 |
| `audit` | Data change audit | 1.0.0 |
| `devicehub` | Device access and monitoring | 0.1.0 |
| `formbuilder` | Form builder | 1.0.0 |
| `identity` | Identity providers | 1.0.0 |
| `im` | Live chat | 0.6.0 |
| `media` | Media optimization | 0.1.0 |
| `pay` | Payment hub | 0.1.0 |
| `report` | Reporting | 1.1.0 |
| `saml` | SAML single sign-on | 0.9.0 |
| `scim` | SCIM user sync | 1.0.0 |
| `security` | Advanced security | 1.0.0 |
| `ticket` | Ticketing | 0.1.0 |
| `workflow` | Workflow | 0.2.0 |

What each plugin does and where it sits in the menu is in the [Built-in module list](features-modules.md). Package layout and installation are in the [Plugin development guide](plugin-dev.md).

> **Important:**
> Free and pro are runtime technical categories, not a legal licence statement. Pricing, trials and transfer terms are governed by the vendor's contract.
