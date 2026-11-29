---
title: Login and authentication
summary: Sign in, recover a password, bind passkeys or third-party accounts, then configure and validate sign-in security.
---

# Login and authentication

After reading this guide, you can sign in, recover your password, bind common sign-in methods, and configure and validate sign-in security as an administrator.

## Take the shortest path

1. **Sign in**: open the login page and use a method enabled by your administrator.
2. **Recover a password**: reset it through a bound email address or phone number.
3. **Bind**: add a passkey or third-party account in Profile.
4. **Admin configuration**: enable sign-in methods in Settings and provide the required information.
5. **Validate and troubleshoot**: use real accounts to check sign-in, lockout, password changes and old-session revocation.

## Sign in

1. Open `/admin/login`.
2. Choose password, phone, third-party or passkey sign-in. Unconfigured methods do not appear and do not produce errors.
3. Enter your account details and complete the captcha when shown.
4. Continue to the admin console after successful authentication.

**Done when:** you reach pages you are allowed to use. Repeated password failures trigger lockout, and captcha checks cannot be skipped on the server.

Password sign-in is enabled by default. Phone sign-in requires a bound phone and configured SMS service. Third-party sign-in must be enabled and fully configured by an administrator. Passkeys must be bound in Profile first.

The login page shows methods allowed by configuration. Every successful method issues the same JWT dual-token pair: two signed login tokens. See the reference below for lifetimes and refresh rules.

## Recover my password

1. Choose Forgot password on the login page.
2. Select an available bound email address or phone number and request a code.
3. Enter the code and your new password, then submit.
4. Sign in again with the new password.

**Done when:** the new password works and all old sessions are invalid.

Codes last 10 minutes, with a 60-second cooldown and at most 5 attempts; hourly limits also apply per IP and per account. If an email address or phone number is not unique among enabled accounts, self-service recovery is rejected without revealing whether the account exists. Ask an administrator to reset it.

Administrator resets and public recovery keep no devices signed in. Successful recovery invalidates every session, JWT, refresh token and WebSocket ticket for the account.

## Bind a passkey or third-party account

### Passkeys

A passkey (Passkey / WebAuthn) lets you sign in with device biometrics or a security key, without a username. It is off by default and must be enabled by an administrator first.

1. Confirm that an administrator enabled `passkey` under Settings → Sign-in methods and saved.
2. Sign in and open Profile → Passkeys.
3. Follow the browser prompts to bind a device or cross-device passkey.
4. Sign out and use the passkey on the login page.

**Done when:** you can sign in without a username and still pass tenant, IP-rule and second-factor checks.

> **Warning:**
> Public deployments require HTTPS. For local development, use `http://localhost:<port>`, not `127.0.0.1` or a LAN IP. Proxies must preserve the Host (domain and port) actually used by the browser; when TLS terminates at a reverse proxy, pass the browser's original scheme in `X-Forwarded-Proto`.

When disabled, or when the current domain or browser is unsupported, both the login button and Profile tab are hidden. Disabling does not delete bound credentials; you can manage them again after re-enabling.

### Third-party accounts

1. Ask an administrator to enable WeCom, DingTalk, Feishu, Google, GitHub, generic OIDC (a third-party sign-in protocol) or another provider.
2. Sign in, open Profile and choose third-party account binding.
3. Follow the redirect to authorize with the provider, then return to the admin console.
4. Sign out and choose the same provider on the login page to verify access.

**Done when:** Profile shows the bound account and provider authorization returns you to this system.

A first third-party sign-in matches an existing account by `match_by`. If none matches, the user is asked to bind an existing account; only `auto_create: true` creates one automatically. Only verified emails count. The authorization callback URL must exactly match the third-party app's configuration.

## Configure sign-in and registration

This section is for administrators.

1. Open Settings → Sign-in methods.
2. Keep at least one usable method: password, a usable phone, or a fully configured third-party provider.
3. Enable the providers you need and complete `client_id`, `client_secret` and `redirect_uris`; WeCom also needs `agent_id`, and OIDC needs `issuer`.
4. Enable `passkey` for passkeys and self-registration when needed.
5. Save, reload the login page and validate each method with a real account.

**Done when:** enabled methods appear, authorization returns correctly, disabled methods stay hidden, and saving needs no restart.

> **Warning:**
> **A passkey cannot be the only recovery sign-in method.** Users without a bound credential cannot use it to enter the admin console. Keep at least one of password, a usable phone or complete third-party sign-in.

`captchaEnabled` under Sign-in security is on by default and takes effect on save. Turning it off removes captchas from sign-in, self-registration and anonymous SMS code requests, but IP rate limits and account lockout remain.

See section 3 of the [Configuration Reference](config.md) and the reference below for configuration keys, fallback merging and registration limits.

## Validate and troubleshoot

1. Test successful sign-in and failure messages for every enabled method.
2. Enter wrong passwords until lockout triggers; wait or ask an administrator to unlock, then try again.
3. Complete real SMS, third-party authorization and passkey flows rather than checking menus alone.
4. Change your own password, confirm other devices sign out, and ensure the current device uses the new token pair returned by the API.
5. Ask an administrator to reset a password or use public recovery, then confirm all old sessions fail.
6. Check HTTPS, Host and callback URLs; use the table below to locate failures.

| Symptom | Check first |
| --- | --- |
| Phone sign-in is hidden | Whether `phone` is enabled, `sms.provider` has a value, and the phone is bound |
| Third-party button is hidden | Complete configuration, runtime switch and successful save |
| Third-party authorization fails | Exact callback URL, outbound internet access and `auth.proxy` |
| Passkey button is hidden | Enabled feature, browser support and HTTPS or localhost secure context |
| Password recovery is unavailable | Email / SMS channel and binding, account existence and unique contact details |
| Devices sign out after a password change | Whether the returned token pair was saved and whether the current device should remain |
| Correct password is still rejected | Active lockout, disabled user or tenant, and cache availability |

**Done when:** success and failure paths behave as expected, old tokens no longer work, and no real secrets remain in the test environment.

## Reference: implementation and boundaries

### Sign-in methods and third-party callbacks

- `GET /api/v1/auth/methods` returns `methods`, `providers`, `registerProviders`, `forgotEnabled` and `passkeyEnabled`.
- Password: `auth.methods` contains `password` and is enabled by default; captcha is optional and repeated password failures lock the account.
- Phone: `auth.methods` contains `phone` and `sms.provider` is non-empty; otherwise the method is hidden.
- Third-party: `auth.providers.<name>` is complete, or the provider is enabled and completed in Settings; settings are read per request and take effect on save.
- Passkey: the Settings `passkey` switch is off by default; WebAuthn support and a secure context are also required.
- Providers include WeCom, DingTalk, Feishu, Google (OIDC, code + PKCE), GitHub and generic OIDC (Keycloak, Casdoor, etc.).
- `state` is single-use and callback URLs are exact-whitelisted. The callback page is `/admin/login/oauth/<provider>`.
- `redirect_uris` must contain that page's full URL. Enabling a provider prefills the current site's address.
- Google / GitHub require outbound internet access; configure `auth.proxy` on restricted networks.

Phone codes last 5 minutes: one per phone per 60 seconds, 10 per phone per day, 10 per IP per hour, and 5 wrong entries void the code.

### Passkey deployment boundaries

- When disabled, unsupported by the domain, or unsupported by the browser, the login button and Profile tab are hidden.
- While disabled, all six `/auth/webauthn/*` endpoints return 403.
- Credential verification is followed by the shared tenant, IP-rule and second-factor checks.
- Challenges are single-use and valid for 2 minutes; deleting a credential immediately prevents further sign-ins with it.
- RP ID and allowed origins derive from the request Host and scheme. The Vite development proxy preserves Host.
- Disabling keeps credentials so they can be managed after re-enabling.

### Captcha forms and protection

`captchaEnabled` is under Settings → Security & sign-in → Sign-in security, on by default and effective on save. The server assigns one of three forms by risk; users cannot downgrade.

| Form | Rules |
| --- | --- |
| Slider puzzle | Default. A notch is cut in a 384×150 backdrop and its X is retried into the legal range; it aligns with the full form width and scales on narrow screens. Dragging into place issues a one-time token. At most 3 verify attempts per challenge; a miss issues a new image |
| Click characters | Automatic after 6 failures. A 384×150 master image has distractors; click 2–3 characters from the strip in order. Positions stay server-side and each click uses tolerance checks. At most 5 attempts |
| Digit image | Manual switch labelled “use an image code instead.” Five digits in 224×72 glyphs with random scaling / slant / wave distortion; valid 60 seconds and single-use. `GET /auth/captcha/:key/audio` reads the same code aloud without consuming it, in zh or en per UI language |

- Sign-in, SMS and registration share one cache key and the `VerifyCaptcha` consumption gate: IP-bound and single-use.
- Tokens carry a form marker: slider `s|`, click `c|`, and unmarked digit text.
- `VerifyCaptchaHard` accepts only click tokens on the server; slider tokens and digit text fail. Scripts that call `/auth/slider` directly are blocked too.
- Digit codes are also unavailable during escalation; the counter self-heals after a fixed 15-minute window.
- Slider trails need at least 6 samples, 150ms–15s duration, at least 40px travel and a landing within ±6px.
- Multi-point speed dispersion and a teleport cap are also checked. The form cannot be switched away; the only UI exit is “use an image code instead.”
- There are 21 backdrop assets, each with a random tone shift applied identically to backdrop and cut-out, so pre-marked libraries cannot find the notch.
- The notch X does not derive from the client-visible key. See [Third-party open-source components](third-party.md) for slider components and licences.
- The keyboard path was removed by product decision; the accessible fallback is the typeable digit code with audio. All forms have a top-right refresh button.
- `/metrics` exposes `nexadmin_auth_captcha_issued_total`, `verify_pass_total` and `verify_fail_total`, split by image / slider / click.
- The same metrics endpoint exposes `escalation_total`, split by slider / click tier.

### Lockout and rate limits

- Consecutive password failures lock the account. The fallback is 5 failures / 15 minutes, and the factory security settings are also 5 failures / 15 minutes.
- Adjust it in the Settings `security` section or with the `login.max_retry` and `login.lock_minutes` system parameters.
- Only password failures count, by username; slider misses only feed the IP-side escalation counter.
- Slider-grinding automation also escalates immediately: after the IP counter passes the hard threshold, the failure response carries `CAPTCHA_REQUIRED_HARD` and the frontend switches to click characters.
- Lockouts are stored in `sys_login_lock` by tenant + username. Cache is only a fast path, so a restart or another instance still rejects a locked account's correct password.
- Expired rows are pruned at most once an hour, triggered when the next lock is created.
- A non-existent user still costs one bcrypt comparison. The response is always “wrong username or password”; the real reason is only logged.
- Lockout treats existing and non-existent usernames alike.
- Recovery endpoints are `POST /auth/forgot/send-code` and `/auth/forgot/reset`, using available email / SMS channels and account bindings.
- Non-unique emails or phone numbers cannot use recovery, account existence is not disclosed, and an administrator must reset the password.
- Turning captcha off does not remove IP rate limits or account lockout.

### How sign-in settings take effect

- Password / phone / passkey switches, provider switches and credentials, redirect URIs, WeCom AgentId, matching rules and outbound proxy are stored in `sys_setting.auth`.
- They are read per request; a save takes effect on the next login-page load without editing `config.yaml` or restarting.
- `config.yaml` is fallback and seed: an unsaved section follows the file entirely.
- A saved provider overrides only filled fields; an empty secret keeps the file or environment value.
- A disabled switch wins even when the file configures the provider.
- Settings GET hydrates file-configured providers as enabled with secrets left blank, preventing misdiagnosis.
- Saves validate with the same merge rules. Missing `client_id` / `client_secret` / `redirect_uris` rejects with `config.auth.provider_incomplete`.
- WeCom also needs `agent_id` and OIDC needs `issuer`; having no sign-in method rejects with `config.auth.no_login_method`.
- Provider adapters are cached by configuration fingerprint. Changed credentials, endpoints or proxy rebuild them on the next authorization, avoiding code exchange with a stale `client_id`.

### Registration rules

- `auth.allow_register` or the `user.register_enabled` system parameter makes the register page reachable.
- Quick sign-up buttons list `registerProviders`; this equals `providers` while registration is open and is empty when closed.
- Password registration uses `POST /auth/register`; provider registration uses `GET /auth/oauth/<provider>/start?intent=register`.
- Registration intent lives in server-side state (`oauthflow.PurposeRegister`) and cannot be forged by the client.
- `start` checks the same runtime switch and returns 404 when closed. It rate-limits 10 per hour by IP in the `oauth_register` bucket shared by all providers.
- That limit is counted separately from password registration.
- On return, `resolveLogin` recognizes an already-bound identity first, then `match_by`; if neither matches, an account is created regardless of provider `auto_create`.
- `auto_create` controls automatic creation on the login side only.
- Creation obeys the package user quota (`ensureUserQuota`) and starts without a password. Use the provider afterwards or set a password in Profile.
- Roles come from `auth.register_roles`, as in password registration, not provider `default_role`; success publishes `user.created`.
- If self-registration closes during authorization, the state's registration intent lapses and the flow returns to login semantics without creating an account. Already-authorized users are not locked out.

### Tokens and sessions

- An access token grants API access and defaults to 30 minutes; a refresh token renews the pair. The factory session policy is a sliding 2-hour idle window with a 12-hour absolute maximum since sign-in; `auth.refresh_ttl` (default 168 hours) is the fallback only when the idle policy is set to 0. Both use HS256 signatures.
- Refresh immediately revokes the old refresh token; logout revokes the current access token and its paired refresh token.
- Revocation records live in cache; cache unavailability rejects requests.
- Optional `auth.single_session: true` keeps only the latest login for a tenant + user and rejects old access / refresh tokens.
- Single-session refresh uses atomic cache compare-and-swap so an old session cannot overwrite a new login. It is off by default; multi-instance use requires shared Redis and identical configuration.
- Every authentication compares user and tenant security versions in shared cache; versions have no TTL.
- Disabling or deleting a user, an admin reset, recovery or directory-sync deactivation advances the user version and clears all of that user's online sessions.
- Suspending / expiring or deleting a tenant, or restoring access from an unusable state, advances the tenant version and clears its sessions.
- Restoring an account or tenant never revives old tokens.
- Changing your own password signs out other devices, keeps the current device and rotates its access / refresh pair.
- Admin resets and public recovery keep no devices; the frontend must save the returned token pair.
- WebSocket upgrades and established connections re-check identity, tenant state and security versions; connections are checked every 30 seconds.
- Disablement, password changes and deletion disconnect by user / tenant. Cross-instance broadcasts only accelerate disconnects; shared-cache versions and periodic checks remain authoritative, and cache failures close connections.
- Online sessions are passively recorded on API access as user + IP + UA; force logout removes the target session.
- Unified revocation relies on security versions and connection cleanup, not a complete online list of historical tokens.
- Users of expired / suspended tenants cannot sign in, refresh or make active requests. Platform super admins and the default tenant are exempt from tenant-state restrictions.
