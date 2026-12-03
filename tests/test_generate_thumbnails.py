import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from generate_thumbnails import main


def test_generates_jpeg_thumbnails_for_images_only(tmp_media: Path) -> None:
    album = tmp_media / "media" / "album"
    Image.new("RGB", (600, 400)).save(album / "IMG.JPG", "JPEG")
    (album / "clip.mov").write_bytes(b"not a video")
    thumbs = tmp_media / "thumbnails"

    assert main(tmp_media / "media", thumbs) == (3, 0, 0)

    assert sorted(p.name for p in (thumbs / "album").iterdir()) == [
        "IMG.jpg",
        "photo.jpg",
        "transparent.jpg",
    ]
    with Image.open(thumbs / "album" / "IMG.jpg") as img:
        assert img.format == "JPEG"
        assert max(img.size) <= 400


def test_second_run_skips_existing(tmp_media: Path) -> None:
    thumbs = tmp_media / "thumbnails"
    main(tmp_media / "media", thumbs)
    assert main(tmp_media / "media", thumbs) == (0, 2, 0)


def test_unreadable_image_is_counted_not_fatal(tmp_media: Path) -> None:
    (tmp_media / "media" / "album" / "broken.jpg").write_bytes(b"not an image")
    assert main(tmp_media / "media", tmp_media / "thumbnails") == (2, 0, 1)
