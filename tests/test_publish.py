import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image

pytest.importorskip("pillow_heif")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import publish

HAS_VIDEOTOOLBOX = (
    shutil.which("ffmpeg") is not None
    and "h264_videotoolbox"
    in subprocess.run(
        ["ffmpeg", "-hide_banner", "-encoders"],
        check=False,
        capture_output=True,
        text=True,
    ).stdout
)


def portrait_jpeg(path: Path) -> None:
    """A 300x200 landscape image tagged 'rotate 90° CW', i.e. a 200x300 portrait photo."""
    img = Image.new("RGB", (300, 200))
    exif = img.getexif()
    exif[0x0112] = 6
    img.save(path, "JPEG", exif=exif)


def hdr_portrait_mov(path: Path) -> None:
    """A 2 s iPhone-style clip: HEVC 10-bit HLG, landscape pixels with a 90° display rotation."""
    raw = path.with_suffix(".raw.mov")
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:d=2:r=30",
            "-f",
            "lavfi",
            "-i",
            "sine=d=2",
            "-c:v",
            "libx265",
            "-x265-params",
            "log-level=error",
            "-pix_fmt",
            "yuv420p10le",
            "-color_primaries",
            "bt2020",
            "-color_trc",
            "arib-std-b67",
            "-colorspace",
            "bt2020nc",
            "-tag:v",
            "hvc1",
            "-c:a",
            "aac",
            str(raw),
        ],
        check=True,
    )
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-display_rotation",
            "90",
            "-i",
            str(raw),
            "-c",
            "copy",
            str(path),
        ],
        check=True,
    )
    raw.unlink()


def video_stream(path: Path) -> dict[str, object]:
    out = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,pix_fmt,width,height,color_transfer",
            "-of",
            "json",
            str(path),
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)["streams"][0]


@pytest.mark.parametrize("album", ["../x", "a//b", "a/./b", "2027 - Annie/2", "a\\b"])
def test_rejects_unsafe_or_numeric_album_names(album: str) -> None:
    with pytest.raises(SystemExit):
        publish.validate_album(album)


def test_accepts_nested_album_names() -> None:
    assert publish.validate_album("/2027 - Annie/Day-1/") == "2027 - Annie/Day-1"


def test_plan_converts_names_and_skips_other_files(tmp_path: Path) -> None:
    for name in ["a.JPG", "b.HEIC", "c.MOV", "notes.txt", ".DS_Store", "Day-2/d.png"]:
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).write_bytes(b"x")

    items, skipped = publish.plan(tmp_path)

    assert [(i.rel.as_posix(), i.kind) for i in items] == [
        ("Day-2/d.png", "image"),
        ("a.JPG", "image"),
        ("b.jpg", "heic"),
        ("c.mp4", "video"),
    ]
    assert skipped == [tmp_path / "notes.txt"]


def test_plan_refuses_two_files_that_would_share_a_name(tmp_path: Path) -> None:
    (tmp_path / "IMG_1.HEIC").write_bytes(b"x")
    (tmp_path / "IMG_1.jpg").write_bytes(b"x")
    with pytest.raises(SystemExit, match="rename one"):
        publish.plan(tmp_path)


def test_heic_becomes_upright_jpeg(tmp_path: Path) -> None:
    src = tmp_path / "p.heic"
    Image.new("RGB", (300, 200)).save(src, "HEIF")
    publish.convert_heic(src, tmp_path / "p.jpg")
    with Image.open(tmp_path / "p.jpg") as img:
        assert img.format == "JPEG"
        assert img.size == (300, 200)


@pytest.mark.skipif(
    not HAS_VIDEOTOOLBOX or shutil.which("rclone") is None,
    reason="needs macOS ffmpeg + rclone",
)
def test_publishes_album_without_overwriting(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    portrait_jpeg(source / "photo.JPG")
    Image.new("RGB", (300, 200)).save(source / "shot.heic", "HEIF")
    hdr_portrait_mov(source / "clip.MOV")
    backup, remote = tmp_path / "backup", tmp_path / "r2"
    argv = [
        str(source),
        "2027 - Test/Day-1",
        "--backup",
        str(backup),
        "--remote",
        str(remote),
    ]

    publish.main(argv)

    album = remote / "media" / "2027 - Test" / "Day-1"
    assert sorted(p.name for p in album.iterdir()) == [
        "clip.mp4",
        "photo.JPG",
        "shot.jpg",
    ]
    assert sorted(
        p.name for p in (remote / "thumbnails" / "2027 - Test" / "Day-1").iterdir()
    ) == [
        "photo.jpg",
        "shot.jpg",
    ]
    with Image.open(
        remote / "thumbnails" / "2027 - Test" / "Day-1" / "photo.jpg"
    ) as thumb:
        assert thumb.size == (200, 300)
    video = video_stream(album / "clip.mp4")
    assert (video["codec_name"], video["pix_fmt"], video["color_transfer"]) == (
        "h264",
        "yuv420p",
        "bt709",
    )
    assert (video["width"], video["height"]) == (180, 320)
    assert b"moov" in (album / "clip.mp4").read_bytes()[:65536]

    (album / "photo.JPG").write_bytes(b"already in R2")
    with pytest.raises(SystemExit, match="NOT replaced"):
        publish.main(argv)
    assert (album / "photo.JPG").read_bytes() == b"already in R2"


def test_dry_run_writes_nothing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "src").mkdir()
    Image.new("RGB", (10, 10)).save(tmp_path / "src" / "a.jpg")
    publish.main(
        [str(tmp_path / "src"), "Album", "--dry-run", "--backup", str(tmp_path / "b")]
    )
    assert "a.jpg -> Album/a.jpg" in capsys.readouterr().out
    assert not (tmp_path / "b").exists()
