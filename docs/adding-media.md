# Adding an album

From the repo root on the Mac:

```bash
uv run scripts/publish.py ~/Desktop/annie-photos "2027 - Annie"
```

That's it. The folder can hold iPhone `.MOV` videos and `.HEIC`/`.JPG`/`.PNG` photos, and
sub-folders become sub-albums (`Day-1/`, `Video/`). To add to a sub-album directly, use
`"2027 - Annie/Day-2"`. Add `--dry-run` first to see what it will do.

The script:

- converts HEIC to JPG and MOV (HEVC/HDR) to H.264 MP4 that plays and seeks in every browser,
  using the Mac's video hardware (about 5x faster than real time for 4K);
- makes thumbnails;
- saves the result into the local site backup,
  `~/Documents/Performance_and_Festival_Archives/_photoshare-site-backup`;
- uploads to R2 and checks the upload. It never replaces or deletes anything already on the
  site, so if it's interrupted just run the same command again.

Your original files are not changed. The album appears on the site as soon as the script prints
its link.

It needs `ffmpeg` and `rclone` (Homebrew), and rclone's `r2` remote.

## Other jobs

```bash
# Put a file on the Downloads page
rclone copy program.pdf r2:photoshare-media/downloads/

# Remove an album from the site
rclone purge "r2:photoshare-media/media/2027 - Annie"
rclone purge "r2:photoshare-media/thumbnails/2027 - Annie"
```

Never use `rclone sync` against R2: it deletes anything that isn't in the source folder.

## If uploads fail with an auth error

The `r2` remote in `~/.config/rclone/rclone.conf` holds an R2 access key. If that key was
revoked, create a new R2 API token (Object Read & Write on `photoshare-media`) in the Cloudflare
dashboard, then run:

```bash
rclone config update r2 access_key_id <id> secret_access_key <secret>
```
