---
title: Third-party open-source components
summary: When and how to check the login slider CAPTCHA components, their versions, licenses, acceptance criteria, and fallback behavior.
---

# Third-party open-source components

Read this page to audit third-party components before an upgrade, confirm versions, licenses and attribution, and verify fallback and first-party validation.

## When to check

1. Before upgrading Go or npm dependencies.
2. Before replacing slider backgrounds, puzzle assets, or drag-interaction components.
3. Before release, when LICENSE files, attribution, and security checks must be confirmed.

Each review must cover the version, package name, license, purpose, wiring, and fallback—not just the version number.

## Component inventory

Three components cooperate in the login slider CAPTCHA: backend rendering, embedded assets, and frontend drag interaction.

| Component | Version / license | Package and source | Purpose |
| --- | --- | --- | --- |
| [go-captcha v2](https://github.com/wenlng/go-captcha) | v2; Apache-2.0 | Go module `github.com/wenlng/go-captcha/v2` | Renders a photo background and a shadowed/masked puzzle piece; wired in `core/auth/slider_render_photo.go` |
| [go-captcha-assets v1.0.7](https://github.com/wenlng/go-captcha-assets) | v1.0.7; Apache-2.0 | Go module `github.com/wenlng/go-captcha-assets` | Embeds 8 photos and 4 puzzle shapes; only a subset is bundled to keep the binary small |
| [rc-slider-captcha v1.9](https://github.com/caijf/rc-slider-captcha) | v1.9; MIT | npm `rc-slider-captcha` | Provides login-page drag interaction; wired in `web/src/framework/pages/login/CaptchaField.tsx` |

## Check versions, licenses, and attribution

1. Confirm the Go module and npm package names still match the table and that versions match this upgrade.
2. Confirm `go-captcha` and `go-captcha-assets` remain Apache-2.0 and `rc-slider-captcha` remains MIT. Resolve compliance before releasing if a license changes.
3. Confirm upstream LICENSE files still ship with the Go modules. Current Go module cache paths are:
   - `go-captcha@v2.0.5/LICENSE`
   - `go-captcha-assets@v1.0.7/LICENSE`
4. Keep this page as the attribution notice and confirm the bundle still includes only the intended subset of 8 backgrounds and 4 shape groups.
5. Keep every upstream source link so users can trace the license text.

## Acceptance criteria

After an upgrade or component replacement, complete these checks:

1. The login page displays the slider, and dragging and animation work.
2. The backend returns background and cut-out dataURIs without exposing the hole's X coordinate to the frontend.
3. A valid trajectory passes `/auth/slider/verify`; an incorrect X or abnormal trajectory is rejected.
4. Asset initialization failure falls back to the hand-drawn slider without breaking login.
5. Versions, package names, licenses, purposes, and LICENSE paths have been rechecked.

## Wiring and fallback

| Stage | Current behavior |
| --- | --- |
| Go rendering | `renderSliderPhoto` and the hand-drawn `renderSlider` share a signature and contract: background/cut-out dataURIs, with the hole's X kept server-side |
| Asset failure | Automatically falls back to `renderSlider` without blocking login |
| Frontend interaction | `rc-slider-captcha` handles dragging and animation only; it does not decide validity |
| First-party verification | Still uses `/auth/slider/verify` for X tolerance and trajectory-behavior checks |

## Reference: internal contract

- Never place the hole's X in frontend responses, dataURIs, logs, or client-inferable APIs.
- The frontend component may change, but it must not bypass `/auth/slider/verify`.
- Fallback addresses unavailable assets; it never weakens X tolerance or trajectory checks.
- go-captcha is Apache-2.0. Upstream LICENSE files ship with the Go modules, and this page is the attribution notice.
