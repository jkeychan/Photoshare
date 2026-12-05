# Adding albums and files

The site lists whatever is in the R2 bucket `photoshare-media`. There is no upload page and no
deploy: copy files into the bucket and they appear on the next page load. Run everything below
on the Mac from the repo root.

| R2 prefix                  | Shows up as                                  |
| -------------------------- | -------------------------------------------- |
| `media/<Album>/...`        | An album on the home page; sub-folders nest  |
| `thumbnails/<Album>/...`   | Grid thumbnails for the images in that album |
| `downloads/<file>`         | A file on the Downloads page                 |

Album and folder names show exactly as written, e.g. `2027 - Annie/Day-1`. Avoid names that are
only digits, since a trailing number in a URL is read as a page number.

## Formats

- Images: `.jpg`, `.jpeg`, `.png` (any case).
- Video: H.264 `.mp4` with faststart, so it plays and seeks in every browser. iPhone `.MOV` files
  are HEVC and only play in Safari; convert them and keep the `.MOV` locally:

  ```bash
  ffmpeg -i in.MOV -c:v libx264 -crf 20 -preset slow -c:a aac -movflags +faststart out.mp4
  ```

  An `.mp4` that is already H.264 only needs `-c copy -movflags +faststart`.

## Add an album

The local backup mirrors the bucket, so build the album there first:
`~/Documents/Performance_and_Festival_Archives/_photoshare-site-backup`.

```bash
B=~/Documents/Performance_and_Festival_Archives/_photoshare-site-backup
ALBUM="2027 - Annie"

# 1. Put the files in place.
mkdir -p "$B/media/$ALBUM"
cp -R /path/to/photos/* "$B/media/$ALBUM/"

# 2. Make thumbnails (skips ones that already exist).
PYTHONPATH=. uv run --no-project --with pillow python scripts/generate_thumbnails.py \
    "$B/media" "$B/thumbnails"

# 3. Upload the album and its thumbnails.
rclone copy "$B/media/$ALBUM" "r2:photoshare-media/media/$ALBUM" --transfers 16 -P
rclone copy "$B/thumbnails/$ALBUM" "r2:photoshare-media/thumbnails/$ALBUM" --transfers 16 -P
```

Use `rclone copy`, never `rclone sync`: sync deletes anything in R2 that is not in the source.

## Add a download

```bash
rclone copy program.pdf r2:photoshare-media/downloads/
```

## Remove something

```bash
rclone purge "r2:photoshare-media/media/$ALBUM"
rclone purge "r2:photoshare-media/thumbnails/$ALBUM"
```

## Credentials

`rclone` uses the `r2` remote in `~/.config/rclone/rclone.conf`, which holds an R2 access key. If
that key is revoked, create a new R2 API token (Object Read & Write on `photoshare-media`) in the
Cloudflare dashboard and run `rclone config update r2 access_key_id <id> secret_access_key <secret>`.
