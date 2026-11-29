---
title: Media Capabilities
summary: Choose, configure, and verify image, video, embed, and map capabilities, with development and troubleshooting details at the end.
---

# Media Capabilities

Read this page to choose the right image, video, or map capability, complete licensing and configuration, and verify the rollout.

## Shortest setup path

1. Choose a capability in "Where each capability lives" to distinguish framework features from the `media` / `maps` plugins.
2. Prepare provider accounts, keys, and playback domains; import a license for each pro plugin you use.
3. Follow the image, video, embed, or map section that matches your task.
4. Run a single-feature test, then complete the "Rollout checklist" near the end.

`media` is a pro plugin and requires a license; `maps` is free and needs no license. Put source under `plugins/` (it compiles with the framework) or install a release package, and confirm the import in `plugins/plugins.go`. For `media`, also import the license in Plugin Management, then restart when `needRestart` requires it.
While a plugin is inactive, its APIs fall through to the "plugin inactive" route, and neither `plg_media_*` nor `plg_maps_setting` is created. At boot, active plugins run migrations and missing menu seeds; existing menu values are never overwritten.

## Where each capability lives

| Capability | Location | Default | Depends on |
| --- | --- | --- | --- |
| WebP derivative on upload, served through `Accept` | Framework file module and uploader | Off; enable in settings | Nothing |
| WebP backfill for existing images | `media` → Media optimizer → Images | Available after plugin licensing | Admin browser and `file:upload` |
| Cloudflare Stream / Bunny direct video upload | `media` → Media optimizer → Videos | Off | Provider account and keys |
| Aliyun / Tencent / existing video registration | Same page | Off | Playback domain |
| Bilibili / YouTube / Cloudflare Stream embeds | Framework rich text and both HTML sanitizers | On | Nothing |
| Map picking and reverse geocoding | Framework `framework/map` + `maps` | Off | Map-provider keys |

Assign permissions by role:

| Permission | Purpose |
| --- | --- |
| `media:optimize` | Media optimizer, image statistics, pending images, video settings, uploads, and ledger APIs |
| `file:upload` | Upload WebP derivatives through the file module's tus endpoint |
| `maps:config` | Map-service configuration; reverse geocoding, geocoding, and POI proxies require login only |

## Images: generate WebP on upload

1. Choose this when new uploads should automatically get a WebP derivative; business code needs no changes.
2. Prerequisites: no plugin is required. Custom uploads must associate the derivative with its original as described under "Developer usage."
3. Configure: open System Settings → Upload limits and enable "Generate WebP copies of images."
4. Verify: upload a JPEG or PNG, confirm the original remains available, and check the behavior below.

Behavior:

- The original is **never overwritten**. The browser creates a WebP at longest edge 2560 and quality 0.82.
- A larger derivative is discarded. GIF, SVG, existing WebP, and AVIF are skipped.
- The URL stays the same. `/files/:id/content` selects the derivative for `Accept: image/webp` and returns `Vary: Accept`; older browsers receive the original.
- Derivatives are hidden rows: absent from file lists and group counts, but included in storage usage. They are deleted with the original and always inherit its visibility.

## Images: backfill existing images

1. Choose this to process eligible existing images, not the whole file store.
2. Prerequisites: license `media`; give the operator `file:upload` and, for the optimizer page, `media:optimize`.
3. Configure: no extra key is required. Eligibility is public, stored JPEG/PNG files without a derivative.
4. Verify: open Media optimizer → Images and run "Generate all" for one page before continuing.

Conversion runs in the **administrator's browser**: fetch → convert → upload. Keep the page open and process one page of 20 at a time.
Private images, GIF, and SVG are excluded. Failed rows stay unchanged and can be retried; "saved this run" counts only bytes saved in that pass. If the page closes or the network drops, reopen it and continue; finished items are not repeated.

## Video: choose a provider

| Provider | Direct upload | Playback URL | Fields |
| --- | --- | --- | --- |
| Cloudflare Stream | Yes, tus | `customer-<sub>.cloudflarestream.com/<uid>/iframe` | Account ID, API token, playback subdomain |
| Bunny Stream | Yes, tus + signature | `<pull zone>.b-cdn.net/<guid>/playlist.m3u8` | Library ID, API key, pull zone |
| Aliyun VOD | No; registration only | `<domain>/<videoId>/index.m3u8` | Playback domain |
| Tencent VOD | No; registration only | `<domain>/<fileId>.m3u8` | Playback domain |

### Cloudflare / Bunny: direct upload

1. Choose this when the browser should upload directly and NexAdmin should not store the video.
2. Prerequisites: obtain account credentials. Cloudflare must enable "Allow MP4 downloads" or direct links return 404; Bunny must enable MP4 Fallback in the library.
3. Configure: open Media optimizer → Videos, enable the provider, fill in its fields, and save.
4. Verify: choose "Upload video," confirm an upload URL is issued and the upload finishes, then open the player and copy the MP4 link from the ledger.

Cloudflare bills by stored and delivered minutes. Bunny bills by storage and traffic and offers a trial period.

### Aliyun / Tencent: register existing videos

1. Choose this when the video is already hosted by the provider and only needs registration and playback here.
2. Prerequisites: prepare a transcoded asset and playback domain. The domain needs ICP filing, or use the provider's test domain.
3. Configure: enable the provider on the same video page, save its playback domain, then choose "Register existing video" and enter the `videoId` / `fileId` and display name.
4. Verify: play the asset from the ledger. Neither provider supports direct upload here or offers "Copy MP4 link."

Aliyun and Tencent bill transcoding and CDN traffic separately; Aliyun storage is free up to 50 GB.

For every provider, video is uploaded directly by the browser or hosted externally: NexAdmin neither stores nor transcodes it. The server derives playback and download URLs from the video ID and ignores client-supplied URLs.

## Content: embed video

1. Choose this for Bilibili, YouTube, or Cloudflare Stream players in rich-text content.
2. Prerequisites: prepare an HTTPS embed URL from an allowed source.
3. Configure: choose Insert video in the editor and paste an MP4 or embed URL. Bilibili video pages, `watch?v=` links, `youtu.be` links, and Cloudflare player URLs are normalized automatically.
4. Verify: save and reopen the content to confirm the player appears. A disallowed iframe is dropped together with its content.

`http://`, arbitrary hosts, `javascript:`, and `srcdoc` are always rejected. The Go-side allowlist must be followed by a binary rebuild; client and server use the same list.

## Maps: pick a location and reverse geocode

1. Choose this for map picking, location display, or coordinate-to-address conversion.
2. Prerequisites: install and activate the free `maps` plugin. Operators only need to sign in; grant `maps:config` only to map-service administrators.
3. Configure: open System → Map service and enable each provider with its keys:
   - AMap: JS API key (sent to the browser) plus web-service key (server-side reverse geocoding only).
   - Baidu: browser AK plus server AK; the server AK must have reverse geocoding enabled.
   - Google: one API key with Maps JavaScript API and Geocoding API enabled.
4. Verify: open a page with `LocationField`, pick a point, and reverse geocode it. Without the plugin, the field must degrade to manual coordinates without blocking submission.

Coordinates follow the provider: AMap GCJ-02, Baidu BD-09, Google WGS-84. Normalize with `gcj02ToWgs84` / `bd09ToGcj02` before storage. Reverse geocoding uses the server proxy, so service keys never reach the browser.

## Rollout checklist

1. The `media` license is imported and `maps` is active. Menus are visible, and migrations for active plugins have created their tables.
2. Enable WebP only when needed; backfill one page and verify the original, derivative, storage usage, and visibility.
3. Verify video credentials: direct-upload providers can upload, play, and copy MP4 links; registration-only providers play by ID.
4. Assign `media:optimize` and `file:upload` by role; reserve `maps:config` for map-service administrators.
5. Rebuild the binary after changing the iframe allowlist or `htmlsafe`.
6. Tell users the limits: Aliyun/Tencent are registration-only, image backfill runs in an administrator's browser, and external providers transcode video.

## Reference: developer usage

- Normal image uploads need no code changes; the framework uploader handles WebP.
- Custom image uploads call `uploadToTus(file, endpoint, { kind: 'image', variantOf: originalId })`.
- Render with `<img src="/api/v1/files/{id}/content">` or a public link; browsers negotiate WebP automatically.
- Map field:

```tsx
import { LocationField, gcj02ToWgs84, type GeoPoint } from '@/framework/map'

const [point, setPoint] = useState<GeoPoint | null>(null)
<LocationField value={point} onChange={setPoint} label="Store location" />
```

## Reference: iframe allowlist and security boundaries

Only these iframe sources are allowed. The list lives in Go and is identical on the client and server:

- `https://www.youtube.com/embed/*`
- `https://www.youtube-nocookie.com/embed/*`
- `https://player.bilibili.com/player.html`
- `https://customer-*.cloudflarestream.com/<uid>/iframe`

The batch job enumerates only public JPEG/PNG files and runs in an administrator's browser. Separate browser and service map keys serve their respective callers; the server proxy must never return service keys to the frontend.

## Reference: troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| AMap returns `USERKEY_PLAT_NOMATCH` | A JS API key was used for a web-service call; create a Web service key |
| Baidu returns `240 APP 服务被禁用` | The AK lacks reverse geocoding or is a browser AK; enable the service or use a server AK |
| MP4 direct link returns 404 | Cloudflare MP4 downloads or Bunny MP4 Fallback is off, or the Aliyun/Tencent asset is not transcoded |
| An iframe is dropped from content | The host is not allowed; use HTTPS with `/embed/`, `/player.html`, or `/<uid>/iframe` |
| Media optimizer lists nothing | There is no eligible public JPEG/PNG, or `media` is unlicensed |
| Backfill stops midway | The page closed or the network dropped; reopen and continue without repeating finished items |
