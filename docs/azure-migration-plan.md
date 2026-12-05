# Photoshare: Azure migration plan

Written 2026-12-03. **Azure subscription ends 2026-12-23.** Goal: move to the cheapest,
lowest-maintenance hosting. Downtime is acceptable (no active users).

## Current state

From the repo and the VM (inventoried 2026-12-03):

- Azure VM `Standard_B2ls_v2` (2 vCPU, 4 GB), resource group `photobucketer`, host `aa.photoshare.me`.
- Docker Compose: Flask/gunicorn `webapp`, `nginx` (TLS, UA/path block rules, login rate
  limit of 5 req/min, serves `/static/media/` directly), `certbot`.
- Media: **197 GB, 1,645 files** in `/mnt/photoshare/media` (1,590 jpg/jpeg, 36 mp4, 19 mov).
  Five top-level albums (years), at most 3 levels deep. The largest videos are **~11 GB each**.
  Thumbnails: 16 MB, generated lazily for images only; videos use `<video>` tags.
  `static/downloads/` and `/mnt/photoshare/uploads` are empty.
- The app is **read-only**: list albums, paginate, serve thumbnails and media, downloads.
  Media is added by copying onto the disk. Login is a single shared bcrypt password.
- Deploy: `ci.yml` `deploy` and `weekly-rebuild.yml` run on a **self-hosted runner on the VM**.
- DNS: `photoshare.me` is registered and hosted at **Porkbun**.
- Security gap today: nginx serves `/static/media/` **without a login check**.

## Target: Cloudflare Worker + R2, shared password kept

| Piece today                      | Replacement                                                   |
|----------------------------------|---------------------------------------------------------------|
| VM + Docker + OS patching        | Worker (TypeScript), no OS                                    |
| 1 TB managed disk                | R2 bucket `photoshare-media` (`media/`, `thumbnails/`, `downloads/`) |
| Shared bcrypt password + session | **Same password hash (`PSHR`)** checked in the Worker, signed session cookie |
| nginx login rate limit           | Cloudflare rate-limiting rule on `POST /` (one rule free)     |
| nginx UA/path block rules        | Cloudflare WAF / Bot Fight Mode                               |
| certbot                          | Cloudflare-managed TLS                                        |
| Lazy Pillow thumbnails           | Pre-generated thumbnails in R2                                |
| Self-hosted runner deploy        | `wrangler deploy` from a GitHub-hosted runner                 |

Every route, **including media**, requires the session cookie, which closes today's gap.

### Password checking and the Workers plan
**Decision (2026-12-03): Workers Free plan.** Verifying a bcrypt hash takes about 100–300 ms
of CPU, over the free plan's 10 ms limit. So the **same family password** is re-hashed once
with PBKDF2-SHA256 (WebCrypto, native code) and stored as the Worker secret `PASSWORD_HASH`.
The iteration count is part of the stored string, so it can be lowered without code changes
if login hits the CPU limit (error 1102). Every other request just checks an HMAC-signed
cookie, which is cheap. If PBKDF2 can't fit, the fallback is Workers Paid ($5/mo).

Login rate limiting: the `workers.dev` mirror has no zone, so there's no WAF rule until DNS
moves. That's acceptable because the shared password is long and random. Add the zone
rate-limiting rule at DNS cutover.

### Cost (verify current pricing)
- R2: (197 − 10 free) GB × $0.015 ≈ **$2.80/mo**, $0 egress.
- Workers Paid: **$5/mo**.
- Total ≈ **$8/mo**. A Linode with 200 GB Block Storage would be about $32/mo plus all the upkeep.
- One-off Azure egress for ~197 GB is about $8, covered by the remaining credit.

### DNS: keep Porkbun as registrar
Porkbun stays the registrar either way. A Worker on `aa.photoshare.me` needs the zone's
**DNS** on Cloudflare. The free plan only supports a full setup (nameservers changed at
Porkbun); keeping DNS at Porkbun with only a CNAME to Cloudflare requires the Business plan.
Options:

1. **Recommended:** point Porkbun's nameservers at Cloudflare (free). Cloudflare imports the
   existing records. Check that MX/TXT records (email, verification) came across before switching.
   Porkbun still owns renewals and billing.
2. Keep Porkbun DNS and use the `*.workers.dev` URL. Nothing to change in DNS, but the site
   address changes and `aa.photoshare.me` would have to redirect there or be retired.
3. The Linode fallback works with Porkbun DNS unchanged (just an A record).

## Timeline (hard deadline 12/23)

| Date      | Phase |
|-----------|-------|
| 12/03–04  | 1. DNS to Cloudflare, R2 bucket, tokens. Start the data copy (several hours). |
| 12/04–05  | 2. Verify the copy, make the Mac backup, generate thumbnails. |
| 12/05–09  | 3–4. Build the Worker, staging deploy, CI. |
| 12/10     | 5. Cutover. VM stopped (deallocated), not deleted. |
| 12/10–19  | 6. Soak. Rollback to Azure is still possible. |
| **12/20** | Delete the Azure resource group (3 days of buffer before 12/23). |

## Phases

### Phase 1: Prepare (no user impact)
- Add `photoshare.me` to Cloudflare (free). Review the imported records and make sure
  `aa` → Azure IP is **DNS-only** (grey cloud). Then change the nameservers at Porkbun.
- Lower the TTL on `aa` to 60s.
- Note the VM's public IP and whether it's static. A dynamic IP changes after deallocation,
  which matters for rollback.
- Create R2 bucket `photoshare-media` (no public access, no r2.dev URL), an R2 API key scoped
  to that bucket, and a Cloudflare API token for Workers deploys.
- Copy `.env` (`FKEY`, `WTFKEY`, `PSHR`, `DOMAIN`) into a password manager.

### Phase 2: Copy data and keep a cold backup
- On the VM: install `rclone` and add an R2 remote. The root disk is 80% full, but rclone is small.
- `rclone copy /mnt/photoshare/media r2:photoshare-media/media --transfers 8 --checksum --s3-chunk-size 64M`
  in `tmux`. rclone uses multipart uploads for the 11 GB videos.
- `rclone check /mnt/photoshare/media r2:photoshare-media/media`. It must report 0 differences.
- **Mac backup:** `rclone copy r2:photoshare-media <external drive>/photoshare` (free R2
  egress). R2 has no versioning, so this copy is what protects against accidental deletion.
- Thumbnails: a script that reuses `thumbnailer.generate_thumbnail()` over every image and
  writes `thumbnails/<path>/<stem>.jpg`, then uploads them to R2. Run it on the VM (the media is
  local there) or on the Mac backup.

### Phase 3: Build the Worker (branch, deployed to staging)
- Wrangler project, R2 binding `MEDIA`, secrets `PSHR` and `FKEY` (cookie signing key).
- Routes, matching today's URLs:
  - `GET /` → login form; `POST /` → bcrypt-verify against `PSHR` and set an HMAC-signed
    cookie (HttpOnly, Secure, SameSite=Lax, 1-day expiry, same as today). Include a CSRF token on the form.
  - `/logout`
  - `/directory/<path>/[<page>/]` → R2 `list` with `prefix`/`delimiter: "/"`, 10 files per page.
  - `/thumb/<path>/<file>` → `thumbnails/<path>/<stem>.jpg`.
  - `/static/media/<path>` → **auth-checked**, streamed from R2 with **Range** support
    (`206`, `Content-Range`) so video seeking works on the large files.
  - `/downloads/`, `/download/<file>/`
  - Icons and CSS → Workers static assets.
- Reject `..`/empty path segments. Keep the current security headers (CSP, HSTS, nosniff, etc.).
- Cloudflare rate-limiting rule: `POST /` on the host, about 5/min per IP, matching nginx.
- Test on `staging.photoshare.me`: wrong and right password, albums, pagination,
  video seek (iOS Safari + Chrome), downloads, and unauthenticated `curl` to a media URL → 302/401.

### Phase 4: CI
- Replace the `deploy` job with `cloudflare/wrangler-action` on `ubuntu-latest` (SHA-pinned
  for ratchet), with `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` as repo secrets.
- Replace the pytest job with Worker tests (vitest + `@cloudflare/vitest-pool-workers`).
- Delete `weekly-rebuild.yml`. Cloudflare patches the runtime, and Dependabot covers npm deps.

### Phase 5: Cut over (minutes of downtime)
1. Freeze media additions. Run a final `rclone sync` + `rclone check` and upload any new thumbnails.
2. Attach the Worker custom domain `aa.photoshare.me`. This replaces the DNS-only A record.
3. Smoke test from outside the network (same list as staging).
4. **Stop and deallocate** the VM. Keep the disks.

### Phase 6: Soak, then decommission (by 12/20)
- Watch with `wrangler tail` and Worker analytics.
- `git tag vm-final` on the last VM-era commit, then remove `Dockerfile`, `docker-compose.yml`,
  `nginx/` and the Flask app from `main`.
- Remove the self-hosted runner (repo Settings → Actions → Runners).
- Confirm the Mac backup matches R2 (`rclone check`), then **delete resource group `photobucketer`**.

## Failover / rollback

| When                                   | Problem                         | Action |
|----------------------------------------|---------------------------------|--------|
| Phases 1–4                             | Anything                        | Nothing to undo. Azure is still serving. |
| Phase 5–6 (until 12/20)                | Worker broken                   | Remove the Worker custom domain, set `aa` A → VM IP (DNS-only), start the VM. About 5 minutes. |
| After Azure is deleted                 | Worker or Cloudflare unusable   | **Linode fallback:** a 2 GB Linode (~$12/mo) with 250 GB Block Storage (~$25/mo), `git checkout vm-final`, `rclone copy r2:photoshare-media/media /mnt/photoshare/media` (or from the Mac backup), restore `.env`, `docker compose up -d`, issue certs, point `aa` at it. About 2 hours plus transfer time. Works with DNS on Cloudflare or Porkbun. |
| Any time                               | R2 data lost or deleted         | `rclone copy <external drive>/photoshare r2:photoshare-media` |
| Never complete the Worker before 12/20 | Deadline                        | Do the Linode lift-and-shift instead. The Phase 2 copy to R2 and the Mac backup still apply, so the deadline is safe either way. |

## Adding media after migration

```
rclone copy ~/new-album r2:photoshare-media/media/<year>/<album>
uv run scripts/make_thumbnails.py ~/new-album <year>/<album>   # generate + upload thumbnails
rclone copy ~/new-album <external drive>/photoshare/media/<year>/<album>
```
