"""Where the song processor keeps its own ffmpeg on each system.

The desktop app looks in the same folder (src/main/keyshift.ts), so these
paths are a promise between the two programs.
"""

import os
from pathlib import Path

import pytest

from utabako_pipeline import download


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    monkeypatch.delenv("XDG_CACHE_HOME", raising=False)
    return tmp_path


@pytest.fixture
def bundled_ffmpeg(tmp_path, monkeypatch):
    """Stands in for the ffmpeg that ships inside the imageio-ffmpeg package."""
    binary = tmp_path / "site-packages" / "ffmpeg-macos-aarch64-v7.1"
    binary.parent.mkdir()
    binary.write_bytes(b"ffmpeg build one")
    monkeypatch.setattr(download, "ffmpeg_exe", lambda: str(binary))
    return binary


def test_cache_folder_on_mac(home, monkeypatch):
    monkeypatch.setattr(download.sys, "platform", "darwin")
    assert download.cache_bin() == home / "Library" / "Caches" / "Utabako" / "bin"


def test_cache_folder_on_windows(home, monkeypatch):
    monkeypatch.setattr(download.sys, "platform", "win32")
    assert download.cache_bin() == home / "AppData" / "Local" / "Utabako" / "bin"
    monkeypatch.setenv("LOCALAPPDATA", str(home / "Elsewhere"))
    assert download.cache_bin() == home / "Elsewhere" / "Utabako" / "bin"


def test_cache_folder_on_linux(home, monkeypatch):
    monkeypatch.setattr(download.sys, "platform", "linux")
    assert download.cache_bin() == home / ".cache" / "utabako" / "bin"
    monkeypatch.setenv("XDG_CACHE_HOME", str(home / "xdg"))
    assert download.cache_bin() == home / "xdg" / "utabako" / "bin"


def test_ffmpeg_is_exposed_under_its_plain_name(home, bundled_ffmpeg, monkeypatch):
    monkeypatch.setattr(download.sys, "platform", "linux")
    folder = Path(download.ffmpeg_dir())
    assert folder == home / ".cache" / "utabako" / "bin"
    assert (folder / "ffmpeg").read_bytes() == b"ffmpeg build one"


def test_ffmpeg_is_named_exe_on_windows(home, bundled_ffmpeg, monkeypatch):
    monkeypatch.setattr(download.sys, "platform", "win32")
    folder = Path(download.ffmpeg_dir())
    assert [entry.name for entry in folder.iterdir()] == ["ffmpeg.exe"]


def test_ffmpeg_is_copied_where_links_are_not_allowed(home, bundled_ffmpeg, monkeypatch):
    # Windows refuses to make links unless developer mode is on.
    monkeypatch.setattr(download.sys, "platform", "win32")

    def refuse(self, target):
        raise OSError("A required privilege is not held by the client")

    monkeypatch.setattr(Path, "symlink_to", refuse)
    binary = Path(download.ffmpeg_dir()) / "ffmpeg.exe"
    assert not binary.is_symlink()
    assert binary.read_bytes() == b"ffmpeg build one"

    # Asking again does not copy it again...
    before = binary.stat().st_mtime_ns
    os.utime(binary, ns=(before - 10**9, before - 10**9))
    stamp = binary.stat().st_mtime_ns
    download.ffmpeg_dir()
    assert binary.stat().st_mtime_ns == stamp

    # ...until the bundled ffmpeg is a different build.
    bundled_ffmpeg.write_bytes(b"ffmpeg build two, a different size")
    download.ffmpeg_dir()
    assert binary.read_bytes() == b"ffmpeg build two, a different size"


def test_link_follows_the_bundled_ffmpeg_when_it_moves(home, bundled_ffmpeg, monkeypatch, tmp_path):
    # Updating the libraries puts ffmpeg somewhere new; the old link must not be left dangling.
    monkeypatch.setattr(download.sys, "platform", "darwin")
    link = Path(download.ffmpeg_dir()) / "ffmpeg"
    moved = tmp_path / "site-packages" / "ffmpeg-macos-aarch64-v8.0"
    moved.write_bytes(b"ffmpeg build two, moved")
    bundled_ffmpeg.unlink()
    monkeypatch.setattr(download, "ffmpeg_exe", lambda: str(moved))
    download.ffmpeg_dir()
    assert link.read_bytes() == b"ffmpeg build two, moved"
