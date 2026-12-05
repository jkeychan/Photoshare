"""Pre-generate every image thumbnail for upload to R2.

Mirrors the Flask app's lazy layout: <thumb_root>/<album path>/<stem>.jpg.
From the repo root (see docs/adding-media.md):

    PYTHONPATH=. uv run --no-project --with pillow python \
        scripts/generate_thumbnails.py <media_root> <thumb_root>
"""

import logging
import sys
from pathlib import Path

from thumbnailer import generate_thumbnail

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}

log = logging.getLogger(__name__)


def main(media_root: Path, thumb_root: Path) -> tuple[int, int, int]:
    """Return (generated, skipped_existing, failed)."""
    generated = skipped = failed = 0
    for src in sorted(media_root.rglob("*")):
        if not src.is_file() or src.suffix.lower() not in IMAGE_SUFFIXES:
            continue
        dest = thumb_root / src.parent.relative_to(media_root) / f"{src.stem}.jpg"
        if dest.is_file():
            skipped += 1
            continue
        try:
            generate_thumbnail(src, dest)
            generated += 1
        except Exception:
            log.exception("Failed to generate thumbnail for %s", src)
            failed += 1
    return generated, skipped, failed


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    generated, skipped, failed = main(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"generated={generated} skipped={skipped} failed={failed}")
