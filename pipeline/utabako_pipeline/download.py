"""Fetching a video and its metadata with yt-dlp, and ffmpeg helpers."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

USER_AGENT = "Utabako/0.1 (karaoke app)"


# ---------------------------------------------------------------- ffmpeg

def ffmpeg_exe() -> str:
    """ffmpeg ships inside the imageio-ffmpeg wheel, so no system install is needed."""
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def cache_bin() -> Path:
    """The folder this app keeps its own tools in, in the place each system expects.

    `src/main/keyshift.ts` looks for ffmpeg in the same folder; the two must agree.
    """
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Caches" / "Utabako" / "bin"
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "Utabako" / "bin"
    return Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "utabako" / "bin"


def ffmpeg_dir() -> str:
    """A folder holding a binary literally named `ffmpeg` (`ffmpeg.exe` on Windows).

    The bundled binary has a versioned filename; yt-dlp and whisper look for
    plain `ffmpeg`, so we expose it through a symlink. Where links are not
    allowed (Windows, unless developer mode is on) a copy does the same job.
    """
    folder = cache_bin()
    folder.mkdir(parents=True, exist_ok=True)
    link = folder / ("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")
    target = ffmpeg_exe()
    if link.is_symlink():
        current = os.path.realpath(link) == os.path.realpath(target)
    else:  # a copy: the same size means the same build
        current = link.exists() and link.stat().st_size == os.path.getsize(target)
    if not current:
        link.unlink(missing_ok=True)
        try:
            link.symlink_to(target)
        except OSError:
            shutil.copy2(target, link)
    return str(folder)


def run_ffmpeg(*args: str) -> None:
    cmd = [ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", *args]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {result.stderr.strip()[-400:]}")


def shift_filter(semitones: int, rate: int = 44100) -> str:
    """The ffmpeg filter that moves audio up or down by `semitones` at the same speed.

    Pitch and speed are tied together: play a recording faster and it sounds
    higher. So this is done in two steps. First the audio is replayed faster
    or slower, which moves the pitch (and, unwanted, the speed). Then `atempo`
    stretches time back by the same factor without touching the pitch.
    """
    factor = 2 ** (semitones / 12)
    return f"asetrate={rate * factor:.3f},aresample={rate},atempo={1 / factor:.6f}"


def shifted_name(role: str, semitones: int) -> str:
    return f"{role}.key{semitones:+d}.m4a"


def shift_song(folder: Path, semitones: int) -> list[str]:
    """Write pitch-shifted copies of a song's backing track and guide vocal."""
    made = []
    for role, bitrate in (("instrumental", "192k"), ("vocals", "128k")):
        source = folder / f"{role}.m4a"
        if not source.exists():
            continue
        target = folder / shifted_name(role, semitones)
        if not target.exists():
            partial = target.with_suffix(".partial.m4a")
            run_ffmpeg("-i", str(source), "-af", shift_filter(semitones), "-c:a", "aac", "-b:a", bitrate, str(partial))
            partial.replace(target)
        made.append(target.name)
    return made


# ---------------------------------------------------------------- yt-dlp

def js_runtime_args() -> list[str]:
    """Tells yt-dlp which JavaScript engine to use; YouTube needs one to solve its player challenges.

    The app lends its own: UTABAKO_NODE names a program that behaves like Node
    (Electron, with ELECTRON_RUN_AS_NODE set by the app), so nothing has to be
    installed. Then that one is used and no other, so downloading works the
    same on every computer, whatever else is installed on it. Run by hand
    there is none to borrow, and whatever is installed is used.
    """
    own = os.environ.get("UTABAKO_NODE")
    if own and os.path.isfile(own):
        # yt-dlp would otherwise prefer a Deno it finds on the computer.
        return ["--no-js-runtimes", "--js-runtimes", f"node:{own}"]
    args = []
    for runtime in ("deno", "node", "bun"):
        if shutil.which(runtime):
            args += ["--js-runtimes", runtime]
    return args


def _ytdlp(*args: str) -> list[str]:
    return [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-warnings", *js_runtime_args(), *args]


_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")


def video_url(video_id: object) -> str | None:
    """The address of a YouTube video, given its id; None for anything that is not one."""
    if isinstance(video_id, str) and _VIDEO_ID.fullmatch(video_id):
        return f"https://www.youtube.com/watch?v={video_id}"
    return None


def fetch_info(url: str) -> dict:
    # ("--" ends the options: whatever follows is an address, however it is spelt.)
    result = subprocess.run(_ytdlp("-J", "--", url), capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"Could not read that video: {result.stderr.strip()[-300:]}")
    return json.loads(result.stdout)


def search(query: str, limit: int = 8) -> list[dict]:
    result = subprocess.run(
        _ytdlp("--flat-playlist", "-J", f"ytsearch{limit}:{query}"),
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(f"Search failed: {result.stderr.strip()[-300:]}")
    entries = json.loads(result.stdout).get("entries") or []
    found = []
    for entry in entries:
        if not entry or not entry.get("id"):
            continue
        thumbs = entry.get("thumbnails") or []
        found.append(
            {
                "videoId": entry["id"],
                "url": f"https://www.youtube.com/watch?v={entry['id']}",
                "title": entry.get("title") or "",
                "channel": entry.get("channel") or entry.get("uploader") or "",
                "duration": entry.get("duration"),
                "thumbnail": thumbs[-1]["url"] if thumbs else None,
            }
        )
    return found


_FORMAT = (
    "bv*[height<=720][vcodec^=avc1]+ba[ext=m4a]/"
    "bv*[height<=720]+ba/b[height<=720]/b"
)


def download(url: str, work: Path, on_progress: Callable[[float], None]) -> Path:
    """Download the video (720p at most) into `work` and return the file."""
    cmd = _ytdlp(
        "-f", _FORMAT,
        "--merge-output-format", "mp4",
        "--ffmpeg-location", ffmpeg_dir(),
        "--newline",
        "--progress-template", "download:PROGRESS %(progress._percent_str)s",
        "-o", str(work / "source.%(ext)s"),
        "--", url,
    )
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert proc.stdout is not None
    # Video and audio arrive as two separate downloads, each counting 0-100.
    part, last = 0, 0.0
    for line in proc.stdout:
        match = re.match(r"PROGRESS\s+([\d.]+)%", line.strip())
        if not match:
            continue
        pct = float(match.group(1)) / 100
        if pct < last - 0.5:
            part += 1
        last = pct
        on_progress(min((part + pct) / 2, 1.0))
    err = proc.stderr.read() if proc.stderr else ""
    if proc.wait() != 0:
        raise RuntimeError(f"Download failed: {err.strip()[-300:]}")
    files = sorted(work.glob("source.*"), key=lambda p: p.stat().st_size, reverse=True)
    if not files:
        raise RuntimeError("Download finished but produced no file.")
    return files[0]


# At most this many caption tracks are fetched: a video can carry dozens of translations.
MOST_CAPTION_TRACKS = 6


def caption_languages(info: dict) -> list[str]:
    """The languages of the captions someone uploaded for this video, the video's own language first.

    Only uploaded ones: what YouTube writes down by itself (`automatic_captions`)
    is no better than our own transcription, and is not looked at.
    """
    tracks = info.get("subtitles") or {}
    languages = [code for code, formats in tracks.items() if formats and code != "live_chat"]
    own = (info.get("language") or "").split("-")[0].lower()
    languages.sort(key=lambda code: code.split("-")[0].lower() != own if own else False)
    return languages[:MOST_CAPTION_TRACKS]


def fetch_captions(url: str, info: dict, work: Path) -> dict[str, str]:
    """Download the video's uploaded captions as WebVTT text, by language. Failure is not fatal."""
    languages = caption_languages(info)
    if not languages:
        return {}
    cmd = _ytdlp(
        "--skip-download",
        "--write-subs",
        "--no-write-auto-subs",
        "--sub-langs", ",".join(languages),
        "--sub-format", "vtt",
        "-o", str(work / "captions.%(ext)s"),
        "--", url,
    )
    try:
        subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.SubprocessError):
        return {}
    found: dict[str, str] = {}
    for language in languages:
        path = work / f"captions.{language}.vtt"
        try:
            found[language] = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
    return found


def fetch_cover(thumbnail_url: str | None, dest: Path) -> bool:
    """Save the video thumbnail as a small JPEG. Failure is not fatal."""
    if not thumbnail_url:
        return False
    raw = dest.with_suffix(".raw")
    try:
        request = urllib.request.Request(thumbnail_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=15) as response:
            raw.write_bytes(response.read())
        run_ffmpeg("-i", str(raw), "-vf", "scale=640:-2", "-frames:v", "1", str(dest))
        return dest.exists()
    except Exception:
        return False
    finally:
        raw.unlink(missing_ok=True)


# ---------------------------------------------------------------- song naming

@dataclass
class SongGuess:
    title: str
    artist: str


_NOISE = (
    r"official|lyrics?|audio|video|music video|mv|m/v|visuali[sz]er|hd|4k|"
    r"remaster(?:ed)?|full ver(?:sion)?\.?|live|performance|歌詞|公式|フル"
)
_BRACKETED_NOISE = re.compile(
    rf"[\(\[【（][^\)\]】）]*(?:{_NOISE})[^\)\]】）]*[\)\]】）]", re.IGNORECASE
)
_TRAILING_NOISE = re.compile(
    r"\s*[-|:]?\s*(official\s+)?(music\s+video|lyric\s+video|audio|mv|m/v)\s*$",
    re.IGNORECASE,
)
_QUOTED_TITLE = re.compile(r"^(?P<artist>.+?)\s*[「『](?P<title>.+?)[」』]")
_CHANNEL_NOISE = re.compile(r"\s*(-\s*topic|vevo|official(\s+channel)?|公式.*)\s*$", re.IGNORECASE)


def clean_title(title: str) -> str:
    title = _BRACKETED_NOISE.sub(" ", title)
    title = re.split(r"\s[|｜]\s", title)[0]  # "Song - Artist | Some Channel"
    title = _TRAILING_NOISE.sub("", title)
    return re.sub(r"\s{2,}", " ", title).strip(" -|")


def guess_song(info: dict) -> SongGuess:
    """Work out the song's title and artist from video metadata.

    Music videos uploaded through a label carry real `track` / `artist`
    fields. Everything else needs the title pulled apart, e.g.
    "Artist - Song (Official Video)" or "Artist「Song」".
    """
    track, artist = info.get("track"), info.get("artist") or info.get("creator")
    if track and artist:
        return SongGuess(track.strip(), artist.split(",")[0].strip())

    raw = info.get("title") or ""
    channel = _CHANNEL_NOISE.sub("", info.get("channel") or info.get("uploader") or "").strip()

    quoted = _QUOTED_TITLE.match(raw)
    if quoted:
        return SongGuess(quoted["title"].strip(), clean_title(quoted["artist"]) or channel)

    cleaned = clean_title(raw)
    for dash in (" - ", " – ", " — ", " / "):
        if dash in cleaned:
            left, right = cleaned.split(dash, 1)
            return SongGuess(right.strip(), left.strip())
    return SongGuess(cleaned or raw, channel)
