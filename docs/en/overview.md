---
title: Admin tour
summary: Find admin pages by task, complete common operations without code, and tell when each task is done.
---

# Admin tour

After reading this guide, you can find the right admin entry by task, complete common operations without code, and tell when each task is done.

A tenant is a customer company's separate workspace; roles determine what you can do, and data scope determines how much data you can see.

> Want to install and start the project first? Read the [Quick start](quickstart.md). For exact API and permission contracts, read [Features & permissions](features.md).

## Find an entry by task

| I want to | Menu entry |
| --- | --- |
| See my tenant's status and plan my work | Dashboard |
| Import or export data in bulk | Import & export → Import center / Export center |
| Add colleague accounts and assign permissions and departments | System → Users / Roles / Departments |
| Change site details, dictionaries, menus or system parameters | System / Settings |
| Publish announcements, manage files or restore deleted records | System → Announcements / Files / Recycle bin |
| Check runtime health, sign-ins or message delivery | Monitoring |
| Install plugins, schedule jobs or expose APIs | Development & security |
| Manage tenants, packages and usage | Tenants |
| Handle chat, tickets, approvals or payments | Business |
| Update website content | Website |
| Change my profile, password or sign-in devices | Top-right avatar → Profile |

> Import center, scheduled jobs, code generator, translation editor, data backup, enterprise SSO, tenants and packages, server / cache / API monitoring, delivery log and corporate website are provided by plugins installed on demand; their sidebar entries do not appear until installed. Core users, roles, departments, menus, dictionaries, settings, files, announcements, recycle bin, online users and operation / sign-in logs are built in.

## Check role boundaries first

| Role | What it can do | What it does not replace |
| --- | --- | --- |
| Platform super admin | Manage cross-tenant settings, languages, global menus, plugins and licences, backups, tenants and packages | These are not ordinary tenant permissions to delegate |
| Super admin | Use super-admin-only features such as backups | Backup access does not imply access to every tenant's data |
| Tenant admin | Manage the company profile, package usage and tenant jobs | Shared platform settings may still be read-only |
| Regular user | Use assigned menus, buttons and data scope | A hidden menu is not API protection |

Permissions are granted through roles; data scope determines whether you see your own records, your department's, or all records. In a multi-tenant deployment, a shared platform setting may show an entry but reject saves with 403 and explain that only a platform administrator can change it.

> **Warning:**
> Before release, use a non-super-admin account to call APIs directly and verify rejection; hidden menus alone are not protection. Disabling, deleting or resetting a password invalidates old sign-ins, and re-enabling an account does not restore old tokens.

## View the dashboard

1. Sign in and open Dashboard.
2. Review stat cards, the 7-day trend, to-dos, shortcuts and recent announcements.
3. Choose Edit layout in the top-right, then drag or hide cards; each user's layout is saved separately.

**Done when:** cards show the current tenant's data and the adjusted layout survives the next sign-in.

Statistics include today's sign-ins, unread messages, total users and storage usage.

## Import or export data

### Export center

An asynchronous export builds the file in the background, then lets you download it.

1. Start an asynchronous export from a business list, or open Import & export → Export center.
2. Check progress and download the result; cancel, retry or delete jobs when needed.
3. Regular users check their own jobs; administrators check all jobs in the tenant.

**Done when:** the job is complete and its result file, such as a user-list xlsx, downloads successfully.

### Import center

1. Open Import & export → Import center.
2. Download the template, fill it in and upload the Excel / CSV file.
3. Review header and required-field validation and the per-row error report; fix failed rows and upload again.

**Done when:** valid data is imported, failed rows are reported separately, and valid records are unaffected. Each module registers the business tables it supports, so a module you have not installed does not appear automatically.

## Manage accounts, organization and permissions

### Users

1. Open System → Users.
2. Create, edit, delete or batch-delete accounts; enable, disable, reset passwords, unlock and assign roles, departments or posts.
3. Use Excel import/export when needed; administrators reset forgotten passwords here.

**Done when:** the account signs in with its assigned role, and old sessions are invalid after disabling, deletion or a password reset.

Re-enabling does not restore old tokens; the user must sign in again. Export jobs go to the export center.

### Roles

1. Open System → Roles and create a role.
2. Select visible menus and available buttons, then set data scope, such as own only, own department or all.
3. Assign the role to users and verify with one of those accounts.

**Done when:** the target user sees only allowed menus and buttons and can access only in-scope data.

### Menus

1. Open System → Menus.
2. Add or remove menus, adjust icons and order, and control visibility.
3. Register button-level permissions here, then assign them in Roles.

**Done when:** the sidebar order and visibility are correct and button permissions can be assigned.

Menus change the site-wide navigation and are platform-level configuration.

### Departments and posts

1. Open System → Departments.
2. Drag multi-level departments to reorder them and maintain posts on the Posts tab.
3. Use departments and posts in the user list or approval flows.

**Done when:** the org tree and posts are correct and user and approval forms can select the target department.

### Dictionaries

1. Open System → Dictionaries.
2. Add or change fixed options for dropdowns and tags, such as Customer tier: A/B/C.
3. Return to a form that uses the dictionary and confirm the options.

**Done when:** the target form shows the right options. Factory dictionaries are protected: rename is allowed, deletion is not.

## Change system settings and maintain data

### Settings

1. Open Settings and select the required section.
2. Enter configuration and test SMS, email, AI or other connections wherever a Test button is available.
3. Save, then verify through a real page or API.

**Done when:** configuration saves and the related feature works with it.

There are 13 sections: site information, sign-in security, sign-in methods, LDAP, SSO, file storage, AI models, SMS, notification channels, map service, languages, parameters and cache. LDAP, SSO and map service come from the optional `ldap`, `sso` and `maps` plugins and do not appear until installed; the rest are built in. Most are platform-level and change one configuration shared by every tenant. Cache shows read-only runtime status.

### Recycle bin

1. Delete a supported record, such as a user, announcement or role.
2. Open System → Recycle bin and restore it when needed.
3. Permanently delete it only after confirming it is no longer needed.

**Done when:** restored records work normally, or permanently deleted records no longer appear.

### Backups

Provided by the optional free `backup` plugin; available once installed.

1. Open System → Backups.
2. Choose Back up now, or configure scheduled backups and retention.
3. Download the backup file and validate it with the restore guide.

**Done when:** the backup exists, downloads, and passes restore validation. This feature is super-admin only.

### Announcements

1. Open System → Announcements and create an announcement.
2. Select everyone, roles, departments or users; edit rich text and optionally schedule or pin it.
3. Enable a login popup for important announcements and review read statistics after publishing.

**Done when:** target users receive it and publishing and read states are correct.

### Files

1. Open System → Files.
2. Create a group and upload files; use resumable uploads for large files.
3. Preview files or create public / signed download links, then check storage usage.

**Done when:** uploads succeed and target users can preview or download. Files belong to the tenant and are limited by its storage quota.

## Install features or connect other systems

### Plugins

1. Open Development & security → Plugins.
2. Install from the marketplace, or review installed versions and licence status.
3. Use each card's switch to enable or disable it; import pro licences here.

**Done when:** the plugin is enabled and its menus and actual APIs work. Some plugins need a restart after being toggled.

The business center shows pages only from installed plugins.

### Scheduled jobs

1. Open Development & security → Scheduled jobs and create a job.
2. Set its time with a 5-field cron expression; run it immediately or configure failure retries.
3. Open the run log to inspect the result.

**Done when:** the job runs on schedule and each run is logged.

### Code generator

1. Open Development & security → Code generator.
2. Select a business table or define one in the wizard; enter field labels, hints, defaults and validation rules.
3. Choose full-stack, backend-only or frontend-only output, then preview compilation, type, SQL and migration checks.
4. Download a zip or write directly to the project using the file plan.

**Done when:** preview checks pass, generated output builds, and existing files and migrations follow the protection rules.

### Single sign-on

Enterprise identity-provider SSO comes from the optional pro `saml` plugin (install and import a licence); letting this site act as an OIDC Provider for downstream apps comes from the optional free `sso` plugin, configured under Settings → Security & sign-in → SSO.

1. Open Settings → Security & sign-in → SSO.
2. Add a corporate identity source and import or refresh metadata from Okta, Entra ID, Keycloak, ADFS or another IdP (corporate identity provider).
3. Configure signing, encryption and role mapping, run self-tests, then enable it.

**Done when:** a test account completes corporate sign-in and logout and its roles match the local account. See the reference below for certificates, versions and diagnostics.

### Open platform

1. Open Development & security → Open platform and register a downstream app.
2. Restrict permissions by assignable roles and set credential call quotas and HMAC (signature-verification) keys.
3. Subscribe to webhook events and review deliveries, call audits and online API docs.

**Done when:** the app calls APIs within its grant, webhook deliveries succeed, and audit records are available.

### Translation editor

1. Open the translation editor and select UI copy.
2. Save and review a draft, then publish it; use version rollback when needed.

**Done when:** pages show the new translation without editing code files.

## Investigate runtime health and message delivery

Operation log, sign-in log and online users are built in; server, cache and API monitoring come from the optional free `monitor` plugin, and delivery log from the optional free `sendlog` plugin.

1. Open Monitoring and choose a page below that matches the symptom.
2. Filter by time, user, endpoint or device to find the abnormal record.
3. Export logs or force sign-out when needed, then inspect the result.

**Done when:** you find the abnormal metric, sign-in attempt or delivery failure and complete follow-up.

| Page | Entry and basic action | Done when |
| --- | --- | --- |
| Operation log | Monitoring → Operation log; records who, when and which endpoint for every write, with filtering, export and daily pruning | The target write operation is found and exported |
| Sign-in log | Monitoring → Sign-in log; records every attempt's success / failure, IP and device | The suspicious attempt is identified |
| Online users | Monitoring → Online users; inspect sessions and force sign-out | The target session is immediately invalidated |
| Server monitoring | Monitoring → Server monitor; inspect CPU, memory, disk, Go runtime and Frontend errors | The abnormal metric or JS error is found |
| Cache monitoring | Monitoring → Cache monitor; inspect Redis / Valkey memory, hit rate and key count | Cache state is confirmed |
| API monitoring | Monitoring → API monitor; inspect QPS (requests per second), latency and error rate over the last 30 seconds | Slow endpoints or error spikes are identified |
| Delivery log | Monitoring → Delivery log; inspect SMS, email and bot results and failure reasons | The delivery failure cause is found |

Start with the sign-in log when investigating a compromised account. Server monitoring samples every 30 seconds and keeps data for 7 days; delivery-log recipients are masked.

## Manage tenants and quotas

Tenants, packages and My tenant come from the optional free `tenant` plugin; without it the framework runs in single-tenant mode and the Tenants menu does not appear.

### Tenants

1. A platform super admin opens Tenants → Tenants.
2. Create a customer-company tenant, set expiry, renew or enable/disable it, and review usage.
3. Before deletion, confirm that no registered business data or isolated database remains.

**Done when:** tenant status and usage are correct, suspension invalidates old sign-ins and connections, and users must sign in again after restoration.

### Packages

1. A platform super admin opens Tenants → Packages.
2. Set user, storage and AI quotas and available menus for each tier.
3. Assign a package to a tenant and check usage.

**Done when:** the tenant is limited by its package and over-quota behavior matches the configuration.

### My tenant

1. A tenant admin opens Tenants → My tenant.
2. Review the company's package, quota and usage, then maintain the company profile.

**Done when:** the profile saves and usage matches Tenant Management.

## Handle customers and business operations

The business center comes from plugins installed on demand; you see only installed plugins' pages.

### Identity verification

1. Open Business → Identity verification.
2. Validate an ID number, or submit a name and ID number for a two-factor check.
3. Review the result ledger.

**Done when:** the result matches the ledger entry.

### Payments

1. Open Business → Payments and connect Alipay, WeChat Pay or another channel.
2. Review payment orders and process refunds, reconciliation, payouts and settlement.
3. Reconcile financial records.

**Done when:** channel transactions succeed, refunds and reconciliation are traceable, and every money movement is recorded.

### Live chat

1. Open Business → Live chat.
2. Visitor messages are auto-assigned or queued; claim a conversation and reply, and transfer it or use quick replies and internal notes when needed.
3. Handle satisfaction ratings, conversation merging and export.

**Done when:** the visitor receives a reply and conversation status and handling records are correct.

### Tickets

1. Open Business → Tickets.
2. Follow the submit → assign → handle → close flow for customer issues.
3. Set priority and SLA (service-level) deadlines, attach files and notes, and apply automation rules.

**Done when:** status, assignee and SLA information are correct and the ticket is eventually closed.

### Approval center

1. An administrator opens Business → Approval center and draws leave, expense or other flows on the BPMN (business-process modelling) canvas.
2. Start an approval and configure or-sign, all-sign and timeout escalation.
3. Withdraw or roll back the process when needed.

**Done when:** a test instance follows the diagram and its approval result and rollback path are correct.

### Device monitoring

1. Open Business → Device monitoring and connect industrial devices such as inverters and PLCs.
2. Review live readings and historical curves and set threshold alarms.
3. Send remote commands when authorized.

**Done when:** readings continue updating, alarms trigger, and command results are traceable.

### Customer master data

1. Open Business → Customer master data.
2. Maintain profiles, contacts, follow-up records and opportunity ledgers.
3. Align members from hotels, shops and other external systems to the same customer.

**Done when:** external identities map to the correct local profile and follow-up history is complete.

## Update the corporate website

The website is the public site visitors browse without signing in. The first item in this group, Open website, opens it in a new tab.

### News and pages

1. Open Website → News / Pages.
2. Edit news or static pages such as About us, choose languages and schedule publishing.
3. Preview the draft, then inspect the public site.

**Done when:** the target-language page is public on schedule and matches the preview.

### Products and categories

1. Open Website → Products / Product categories.
2. Edit galleries, prices and minimum order quantities, then publish or unpublish products.
3. Maintain multi-level categories and inspect the public site.

**Done when:** products appear in the correct category and public status matches your changes.

### Messages

1. Open Website → Messages.
2. Review enquiries submitted from the Contact page and their unread badges.
3. Mark them To follow up, Followed up or Ignored; use batch actions and export when needed.

**Done when:** statuses update and handling remains traceable.

### Navigation

1. Open Website → Navigation.
2. Add internal pages or external links and assign them to Header or Footer slots.
3. Inspect desktop and mobile navigation on the public site.

**Done when:** the header shows the top navigation bar, and the footer renders each top-level item as a column heading with its children as links in that column. If no footer items are configured, the theme's built-in footer is used.

### Features

1. Open Website → Features.
2. Edit the copy and icons of Product features cards on the home page.
3. Inspect the public home page.

**Done when:** card text, icons and order match expectations.

### Site settings

1. Open Website → Site settings.
2. Set the name, logo, home title, hero imagery, footer and SEO; configure enquiry CC recipients, the chat widget and the privacy-policy URL.
3. Choose the website's default language and save; language-route changes require a restart.

**Done when:** public branding and basic settings are correct, and robots.txt, CC delivery and the chat switch behave as expected. See the reference below for light/dark fallback and language rules.

## Manage my own account

1. Choose the top-right avatar → Profile.
2. Edit your profile and password, bind a phone number or third-party account, and manage sign-in devices.
3. Bind two-factor authentication and create personal access tokens for the open API.

**Done when:** your profile saves, bindings work, and unwanted devices or tokens have been removed.

Changing your own password signs out other devices and keeps only the current one. Administrator resets and public password recovery keep no device signed in.

## Reference: advanced configuration and boundaries

### SSO versions, certificates and sessions

- HTTP-Redirect and HTTP-POST are supported, along with metadata import/refresh, signing and encryption policies, and two-step certificate rollover.
- IdP / SP certificate expiry triggers alerts; self-tests and safe operation auditing help diagnose issues first.
- External base URL under Basic info pins the public SP http(s) origin. After it is set, ACS, SLO, SP metadata and sign-in return URLs no longer depend on Host or proxy headers.
- Creating, updating and toggling creates configuration versions; automatic refresh creates one only when metadata content actually changes.
- Inspect field differences and roll back under Diagnostics & governance → Config versions. Rollback keeps the current SP certificate and private key and restores other settings from the selected version.
- Live SSO / SLO round-trip tests open the IdP in a separate window and return a standalone result page without issuing a NexAdmin session; SLO tests require a NameID.
- Diagnostic events store redacted details and a correlation ID, never raw assertions or private keys. SAML sessions are persisted so local access / refresh tokens can be revoked per session; IdP SLO updates the corresponding database sessions.
- Disabling or deleting a source revokes roles granted by that source. Group mappings preview effective additions and revocations and support exact SCIM external-ID matching and explicit empty-group revocation.
- Role reconciliation runs after second-factor verification and revokes only SAML-created assignments, never claiming or deleting manual ones. First-time role initialization can resume after interrupted MFA, and missing assignments are repaired from actual role rows.
- Manual role replacement applies only additions/removals: unchanged assignments keep provenance, while added or removed roles invalidate corresponding records in the same transaction. Role renames do not break assignment identity.

### Code-generator file and migration protection

- Direct writes show a file plan first and preserve existing files by default.
- Overwrites are backed up and rolled back on failure; applied or conflicting migrations cannot be rewritten.
- Decimal values stay strings and nullable fields preserve NULL, avoiding precision loss or changed empty values.

### Advanced website settings

- Light and dark hero images can be set separately. Dark falls back to light when only light is set; empty fields restore the theme defaults.
- SEO supports a whole-file robots.txt override; clearing it restores default rules.
- Empty enquiry CC recipients fall back to the contact email.
- Turning off the website-chat widget removes both its DOM and scripts.
- When Default language follows the browser, the first visit opens the matching language. When one language is pinned, it owns the root path, the previous default moves under a prefix, and a restart is required.

### Mobile conversation and ticket deep links

- Live chat offers queue and detail views after a conversation is selected; the detail URL stays synchronized with browser back/forward navigation.
- Closing or deleting the current chat conversation clears its URL deep link.
- Tickets keep a return path between queue and detail, including when a detail deep link is invalid or fails to load.
