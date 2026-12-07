# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow>=13.0.0", "pillow-heif>=1.0.0"]
# ///
"""Publish a folder of photos and videos as a photoshare album.

    uv run scripts/publish.py ~/Desktop/annie-photos "2027 - Annie/Day-1"

Converts what browsers can't show (HEIC -> JPG; MOV/HEVC/HDR -> H.264 MP4),
makes thumbnails, saves everything into the local site backup, then copies it
to R2. It never overwrites or deletes anything already in R2, so re-running
after an interruption only uploads what is missing. Originals are untouched.
Needs ffmpeg and rclone (with the `r2` remote) on the Mac.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote

from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from thumbnailer import generate_thumbnail

register_heif_opener()

DEFAULT_BACKUP = Path(
    "~/Documents/Performance_and_Festival_Archives/_photoshare-site-backup"
).expanduser()
DEFAULT_REMOTE = "r2:photoshare-media"
SITE = (
    f"https://{os.environ['PHOTOSHARE_DOMAIN']}"
    if "PHOTOSHARE_DOMAIN" in os.environ
    else ""
)

KEEP = {".jpg", ".jpeg", ".png"}
HEIC = {".heic", ".heif"}
VIDEO = {".mov", ".mp4", ".m4v"}
HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}
# Display-matrix rotation (ffprobe degrees) -> transpose_vt direction.
TRANSPOSE = {
    90: "cclock",
    -270: "cclock",
    -90: "clock",
    270: "clock",
    180: "reversal",
    -180: "reversal",
}


@dataclass(frozen=True)
class Item:
    src: Path
    rel: Path  # output path inside the album
    kind: str  # "image" | "heic" | "video"


def validate_album(album: str) -> str:
    parts = album.strip("/").split("/")
    for part in parts:
        if part in {"", ".", ".."} or "\\" in part or "\0" in part:
            raise SystemExit(f"Bad album name: {album!r}")
    if parts[-1].isdigit():
        raise SystemExit(
            "The last part of the album name can't be only digits (it reads as a page number)."
        )
    return "/".join(parts)


def plan(source: Path) -> tuple[list[Item], list[Path]]:
    """Return (items to publish, skipped files). Exits on output-name clashes."""
    items: list[Item] = []
    skipped: list[Path] = []
    for src in sorted(source.rglob("*")):
        if not src.is_file() or any(
            p.startswith(".") for p in src.relative_to(source).parts
        ):
            continue
        rel = src.relative_to(source)
        ext = src.suffix.lower()
        if ext in KEEP:
            items.append(Item(src, rel, "image"))
        elif ext in HEIC:
            items.append(Item(src, rel.with_suffix(".jpg"), "heic"))
        elif ext in VIDEO:
            items.append(Item(src, rel.with_suffix(".mp4"), "video"))
        else:
            skipped.append(src)
    seen: dict[str, Path] = {}
    for item in items:
        key = item.rel.as_posix().lower()
        if key in seen:
            raise SystemExit(
                f"Both {seen[key]} and {item.src} would become {item.rel}; rename one."
            )
        seen[key] = item.src
    return items, skipped


def convert_heic(src: Path, dest: Path) -> None:
    with Image.open(src) as img:
        exif = img.getexif()
        exif.pop(0x0112, None)  # orientation is applied below
        ImageOps.exif_transpose(img).convert("RGB").save(
            dest, "JPEG", quality=90, exif=exif
        )


@dataclass(frozen=True)
class VideoInfo:
    codec: str
    pix_fmt: str
    transfer: str
    rotation: int
    duration: float


def probe(src: Path) -> VideoInfo:
    out = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,pix_fmt,color_transfer:stream_side_data=rotation:format=duration",
            "-of",
            "json",
            str(src),
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    data = json.loads(out)
    stream = data["streams"][0]
    rotation = next(
        (
            int(d["rotation"])
            for d in stream.get("side_data_list", [])
            if "rotation" in d
        ),
        0,
    )
    return VideoInfo(
        codec=stream.get("codec_name", ""),
        pix_fmt=stream.get("pix_fmt", ""),
        transfer=stream.get("color_transfer", ""),
        rotation=rotation,
        duration=float(data["format"]["duration"]),
    )


def is_web_ready(info: VideoInfo) -> bool:
    return (
        info.codec == "h264"
        and info.pix_fmt == "yuv420p"
        and info.transfer not in HDR_TRANSFERS
    )


def convert_video(src: Path, dest: Path) -> None:
    """Remux web-ready H.264 with faststart; otherwise re-encode on the GPU to 8-bit SDR H.264."""
    info = probe(src)
    tmp = dest.with_suffix(".partial.mp4")
    if is_web_ready(info):
        cmd = [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(src),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c",
            "copy",
        ]
    else:
        vf = "scale_vt=color_matrix=bt709:color_primaries=bt709:color_transfer=bt709"
        if direction := TRANSPOSE.get(info.rotation):
            vf += f",transpose_vt=dir={direction}"
        cmd = [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-noautorotate",
            "-hwaccel",
            "videotoolbox",
            "-hwaccel_output_format",
            "videotoolbox_vld",
            "-i",
            str(src),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            vf,
            "-c:v",
            "h264_videotoolbox",
            "-q:v",
            "65",
            "-profile:v",
            "high",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
        ]
    subprocess.run([*cmd, "-movflags", "+faststart", str(tmp)], check=True)
    if abs(probe(tmp).duration - info.duration) > 0.5:
        raise SystemExit(
            f"Converted video is a different length than {src}; left it at {tmp}"
        )
    tmp.replace(dest)


def prepare(items: list[Item], album_dir: Path, thumb_dir: Path) -> None:
    for n, item in enumerate(items, 1):
        dest = album_dir / item.rel
        print(f"[{n}/{len(items)}] {item.rel}", flush=True)
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            if item.kind == "image":
                shutil.copy2(item.src, dest)
            elif item.kind == "heic":
                convert_heic(item.src, dest)
            else:
                convert_video(item.src, dest)
        if item.kind != "video":
            thumb = thumb_dir / item.rel.with_suffix(".jpg")
            if not thumb.exists():
                generate_thumbnail(dest, thumb)


def upload(local: Path, remote: str) -> None:
    exclude = ["--exclude", "*.partial.mp4"]
    subprocess.run(
        [
            "rclone",
            "copy",
            str(local),
            remote,
            "--ignore-existing",
            *exclude,
            "--transfers",
            "16",
            "--multi-thread-streams",
            "8",
            "--stats-one-line",
            "-P",
        ],
        check=True,
    )
    check = subprocess.run(
        ["rclone", "check", str(local), remote, "--one-way", "--size-only", *exclude],
        check=False,
    )
    if check.returncode:
        raise SystemExit(
            "Some files already on the site differ from yours and were NOT replaced (listed above). "
            "Rename yours, or delete the old ones from R2 first."
        )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "source",
        type=Path,
        help="folder of photos/videos (sub-folders become sub-albums)",
    )
    parser.add_argument(
        "album",
        help='album name on the site, e.g. "2027 - Annie" or "2027 - Annie/Day-1"',
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="show what would happen and stop"
    )
    parser.add_argument(
        "--backup", type=Path, default=DEFAULT_BACKUP, help=argparse.SUPPRESS
    )
    parser.add_argument("--remote", default=DEFAULT_REMOTE, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    album = validate_album(args.album)
    if not args.source.is_dir():
        raise SystemExit(f"Not a folder: {args.source}")
    items, skipped = plan(args.source)
    if not items:
        raise SystemExit("No photos or videos found.")
    for path in skipped:
        print(f"skipping (not a photo/video): {path}")
    counts = {k: sum(i.kind == k for i in items) for k in ("image", "heic", "video")}
    print(
        f"Album: {album}\n  {counts['image']} JPG/PNG, {counts['heic']} HEIC -> JPG, {counts['video']} videos -> MP4"
    )
    if args.dry_run:
        for item in items:
            print(f"  {item.src.name} -> {album}/{item.rel.as_posix()}")
        return

    album_dir = args.backup / "media" / album
    thumb_dir = args.backup / "thumbnails" / album
    prepare(items, album_dir, thumb_dir)
    print("Uploading to R2 (existing files are never replaced)...")
    upload(album_dir, f"{args.remote}/media/{album}")
    if thumb_dir.exists():
        upload(thumb_dir, f"{args.remote}/thumbnails/{album}")
    print(f"Done: {SITE}/directory/{quote(album)}/")


if __name__ == "__main__":
    main()
