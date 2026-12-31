"""The `.uta` song file.

A `.uta` file is a ZIP archive, stored without compression because the media
inside is already compressed. Layout:

    manifest.json     what the song is and which files belong to it (always first)
    melody.json       the note bars: [{t, d, p}] = start, duration, MIDI pitch
    lyrics.json       lines of words, each word with a start and duration;
                      Japanese lines also carry `ruby`: furigana as
                      [{s, e, r}] = start, end (characters), reading
    instrumental.m4a  the backing track
    vocals.m4a        the original singer, for the guide-vocal control
    video.mp4         the picture, without sound (optional)
    cover.jpg         thumbnail (optional)
"""

from __future__ import annotations

import json
import shutil
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path

FORMAT = "utabako-song"
VERSION = 1
EXTENSION = ".uta"


def safe_filename(text: str) -> str:
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]', " ", text)
    return re.sub(r"\s+", " ", text).strip()[:120] or "song"


def write_song(
    out_dir: Path,
    *,
    song_id: str,
    title: str,
    artist: str,
    duration: float,
    source: dict,
    melody: dict,
    lyrics: dict,
    files: dict[str, Path | None],
    span: list[float] | None = None,
) -> tuple[Path, dict]:
    """Pack everything into one `.uta` file and return (path, manifest).

    `span` is the part of the recording that is the song, as [start, end] in
    seconds, when that is not all of it (see span.py).
    """
    present = {role: path for role, path in files.items() if path and path.exists()}
    manifest = {
        "format": FORMAT,
        "version": VERSION,
        "id": song_id,
        "title": title,
        "artist": artist,
        "duration": round(duration, 3),
        "source": source,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "files": {role: path.name for role, path in present.items()},
        "lyricsSource": lyrics.get("source"),
        "language": lyrics.get("language"),
        "hasFurigana": bool(lyrics.get("furigana")),
        "noteCount": len(melody.get("notes", [])),
        "lineCount": len(lyrics.get("lines", [])),
    }
    set_span(manifest, span)

    out_dir.mkdir(parents=True, exist_ok=True)
    name = safe_filename(f"{artist} - {title}" if artist else title)
    target = out_dir / f"{name} [{song_id}]{EXTENSION}"
    partial = target.with_suffix(".partial")

    with zipfile.ZipFile(partial, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        archive.writestr("melody.json", json.dumps(melody, ensure_ascii=False))
        archive.writestr("lyrics.json", json.dumps(lyrics, ensure_ascii=False))
        for path in present.values():
            archive.write(path, path.name)
    partial.replace(target)  # a half-written song never appears in the library
    return target, manifest


def set_span(manifest: dict, span: list[float] | None) -> None:
    """Record which part of the recording is the song, or that all of it is."""
    if span:
        manifest["span"] = {"start": float(span[0]), "end": float(span[1])}
    else:
        manifest.pop("span", None)


def read_song(path: Path) -> tuple[dict, dict]:
    """Return (manifest, lyrics) from a song file."""
    with zipfile.ZipFile(path) as archive:
        return json.loads(archive.read("manifest.json")), json.loads(archive.read("lyrics.json"))


def replace_parts(path: Path, parts: dict[str, dict]) -> None:
    """Rewrite a song file with new versions of some of its JSON parts, keeping everything else.

    As with `replace_lyrics`, the new file is written alongside and swapped in at the end.
    """
    partial = path.with_suffix(".partial")
    with zipfile.ZipFile(path) as old, zipfile.ZipFile(partial, "w", zipfile.ZIP_STORED) as new:
        # The manifest stays first in the archive, where listing the library looks for it.
        for name in sorted(parts, key=lambda each: each != "manifest.json"):
            indent = 2 if name == "manifest.json" else None
            new.writestr(name, json.dumps(parts[name], ensure_ascii=False, indent=indent))
        for item in old.infolist():
            if item.filename not in parts:
                new.writestr(item.filename, old.read(item.filename))
    partial.replace(path)


def apply_edit(path: Path, changes: dict) -> dict:
    """Save what was changed by hand in the editor: lyric lines, notes, and where the song starts and ends.

    The first time a song is edited its original is kept beside it as
    `.before-edit`. Returns the new manifest.
    """
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        lyrics = json.loads(archive.read("lyrics.json"))
        melody = json.loads(archive.read("melody.json"))
    lines = sorted(changes["lines"], key=lambda line: line["start"])
    notes = sorted(changes["notes"], key=lambda note: note["t"])
    lyrics["lines"] = lines
    melody["notes"] = notes
    if notes:
        melody["low"] = min(note["p"] for note in notes)
        melody["high"] = max(note["p"] for note in notes)
    span = changes.get("span")
    set_span(manifest, [span["start"], span["end"]] if span else None)
    # Marked as edited: the app then shows it exactly as saved, without tidying it up again.
    manifest.update(lineCount=len(lines), noteCount=len(notes), edited=True)
    backup = path.with_suffix(".before-edit")
    if not backup.exists():
        shutil.copy2(path, backup)
    replace_parts(path, {"manifest.json": manifest, "lyrics.json": lyrics, "melody.json": melody})
    return manifest


def replace_lyrics(path: Path, manifest: dict, lyrics: dict) -> None:
    """Rewrite a song file with new lyrics and manifest, keeping everything else.

    The new file is written alongside and swapped in at the end, so a crash
    part-way through leaves the original untouched.
    """
    partial = path.with_suffix(".partial")
    replaced = {"manifest.json", "lyrics.json"}
    with zipfile.ZipFile(path) as old, zipfile.ZipFile(partial, "w", zipfile.ZIP_STORED) as new:
        new.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        new.writestr("lyrics.json", json.dumps(lyrics, ensure_ascii=False))
        for item in old.infolist():
            if item.filename not in replaced:
                new.writestr(item.filename, old.read(item.filename))
    partial.replace(path)
