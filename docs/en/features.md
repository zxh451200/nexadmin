---
title: Features & permissions
summary: Find module, sign-in, open platform, quota, plugin licensing, permission-code, and acceptance reference by task.
---

# Features & permissions

After reading this reference, you can find the right feature document and understand its behaviour, API scope, and acceptance boundaries.

## What do I want to find?

- Built-in modules and plugins: [Built-in module list](features-modules.md).
- Sign-in methods, tokens, lockout and captcha: [Login and authentication](features-auth.md).
- PATs, app signatures, roles, data scopes and tenant quotas: [Open platform and access](features-access.md).
- Plugin installation, licensing and toggling: [Plugins and licensing](features-plugins.md).
- Endpoints for a permission code: [Permission codes and endpoints](features-permissions.md).

## Scope of the answers

This is a **reference for verification**, not a tutorial or an environment acceptance report.

It answers “does this exist, who can use it, which endpoint serves it, and what rules apply”. The source delivery has the following baseline:

| Item | Baseline |
| --- | --- |
| Built-in modules | 30 |
| Setup wizard | 6 steps |
| Database dialects | MySQL / MariaDB / PostgreSQL, 3 in total |
| Production delivery | 1 binary with the frontend embedded |

## Terms and conventions

- It documents **actual system behaviour**, not design intent. When it disagrees with the code, the code wins — report the mismatch as a bug.
- Tenant isolation follows the model's embedded base. `TenantModel` has `tenant_id` and automatically scopes queries, so it is tenant-level; `PlatformModel` is platform-level.
- Write endpoints for `PlatformModel` additionally require a platform-level caller through `core.RequirePlatform()`.
- All API paths are under `/api/v1`; only `/healthz` and `/metrics` sit at the root.
- Permission codes are written `module:action`, for example `ticket:edit`. See [Open platform and access](features-access.md) for data-scope rules.
- Parameter meanings and defaults live in the [Configuration reference](config.md); deployment steps live in the [Deployment guide](deploy.md). Neither is repeated here.

## Topic index

| Topic | What the document answers |
| --- | --- |
| [Built-in module list](features-modules.md) | What each built-in module and plugin does, and where it lives |
| [Login and authentication](features-auth.md) | Sign-in methods, token lifetimes, lockout and captcha rules |
| [Open platform and access](features-access.md) | Open platform access, roles and data scopes, tenant quotas |
| [Plugins and licensing](features-plugins.md) | How plugins are delivered, what a licence validates, and how to toggle them |
| [Permission codes and endpoints](features-permissions.md) | Which endpoints a permission code covers |
| [Quick start](quickstart.md) | How to get an environment running |
| [Admin tour](overview.md) | How to use each admin page |

## Acceptance boundaries

- Migrations, sign-in and callbacks must be verified against a real database. This reference gives acceptance criteria only; manual replay recipes are kept out of published docs.
- Real databases, Redis multi-instance deployments, LDAP/AD/CAS, browser flows and deployment paths still need separate validation.
- An endpoint or behaviour appearing here does not mean those environments have passed acceptance.
