"""Command line entry point. The desktop app runs this and reads JSON lines.

    python -m utabako_pipeline info    --url URL
    python -m utabako_pipeline search  --query TEXT
    python -m utabako_pipeline process --url URL --out-dir DIR [--title T --artist A]
    python -m utabako_pipeline process --input-file FILE --out-dir DIR --title T
    python -m utabako_pipeline furigana --song FILE.uta
    python -m utabako_pipeline retime   --song FILE.uta
"""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
import tempfile
import traceback
from pathlib import Path

from . import progress


def _info(args) -> None:
    from .download import fetch_info, guess_song

    info = fetch_info(args.url)
    guess = guess_song(info)
    progress.emit(
        {
            "type": "info",
            "videoId": info.get("id"),
            "title": guess.title,
            "artist": guess.artist,
            "videoTitle": info.get("title"),
            "duration": info.get("duration"),
            "thumbnail": info.get("thumbnail"),
        }
    )


def _search(args) -> None:
    from .download import search

    progress.emit({"type": "results", "results": search(args.query, args.limit)})


def _furigana(args) -> None:
    """Add furigana to a song processed before the app knew how."""
    from . import bundle, furigana

    path = Path(args.song).expanduser()
    manifest, lyrics = bundle.read_song(path)
    lyrics["furigana"] = furigana.add_to_lyrics(lyrics)
    manifest["hasFurigana"] = lyrics["furigana"]
    bundle.replace_lyrics(path, manifest, lyrics)
    progress.emit({"type": "done", "path": str(path), "manifest": manifest})


def _shift(args) -> None:
    """Render an unpacked song's audio in another key."""
    from .download import shift_song

    if not -12 <= args.semitones <= 12 or args.semitones == 0:
        raise RuntimeError("Key change must be between -12 and +12 semitones, and not 0.")
    progress.emit({"type": "shifted", "files": shift_song(Path(args.dir).expanduser(), args.semitones)})


def _edit(args) -> None:
    """Save changes made by hand in the app's editor into a song file."""
    import json

    from . import bundle

    path = Path(args.song).expanduser()
    changes = json.loads(Path(args.changes).read_text(encoding="utf-8"))
    manifest = bundle.apply_edit(path, changes)
    progress.emit({"type": "done", "path": str(path), "manifest": manifest})


def _retime(args) -> None:
    """Redo the lyrics of an existing song from its own vocal track.

    Useful after the timing rules improve, or when a song's lyrics came out
    badly. The original file is kept beside the new one as `.before-retime`
    (the first time only, so that it stays the original).
    """
    import zipfile

    from . import bundle, download, lyrics, melody, span

    os.environ["PATH"] = download.ffmpeg_dir() + os.pathsep + os.environ.get("PATH", "")
    path = Path(args.song).expanduser()
    manifest, _old = bundle.read_song(path)
    work = Path(tempfile.mkdtemp(prefix="utabako-"))
    try:
        progress.report("melody", 0.0, "Mapping the melody")
        with zipfile.ZipFile(path) as archive:
            archive.extract("vocals.m4a", work)
        vocals_wav = work / "vocals.wav"
        download.run_ffmpeg("-i", str(work / "vocals.m4a"), "-ac", "1", "-ar", "44100", str(vocals_wav))
        times, midi = melody.track_pitch(vocals_wav)
        spans = melody.voiced_spans(times, midi)
        progress.report("melody", 1.0, None)
        music = None
        try:
            with zipfile.ZipFile(path) as archive:
                archive.extract("instrumental.m4a", work)
            music = span.music_span(span.loudness(work / "instrumental.m4a"))
        except Exception as error:  # the song is still a song without knowing where its music starts
            print(f"could not measure where the music starts: {error}")

        # The captions uploaded with the video, if the song came from one.
        captions, video_language = {}, None
        # The address is made here from the video's id, and only from a well-formed one: a song file can come
        # from anywhere, and whatever its own "url" says is not handed to the downloader.
        origin = manifest.get("source") or {}
        video_url = download.video_url(origin.get("videoId")) if origin.get("kind") == "youtube" else None
        if video_url:
            try:
                info = download.fetch_info(video_url)
                captions, video_language = download.fetch_captions(video_url, info, work), info.get("language")
            except Exception as error:  # re-timing works without them
                print(f"could not look for the video's captions: {error}")

        data = lyrics.build(
            vocals_wav, manifest["title"], manifest["artist"], manifest["duration"], spans,
            lambda f, message: progress.report("lyrics", f, message),
            music=music,
            captions=captions,
            video_language=video_language,
        )
        data.pop("matchedTitle", None)
        data.pop("matchedArtist", None)
        if not data["lines"]:
            raise RuntimeError("No lyrics could be timed, so the song was left as it was.")
        manifest.update(lyricsSource=data["source"], language=data["language"], hasFurigana=bool(data.get("furigana")), lineCount=len(data["lines"]))
        bundle.set_span(manifest, data.pop("span", None))
        # The first original is the one worth keeping: a second re-timing must not replace it with the first's result.
        backup = path.with_suffix(".before-retime")
        if not backup.exists():
            shutil.copy2(path, backup)
        bundle.replace_lyrics(path, manifest, data)
        progress.emit({"type": "done", "path": str(path), "manifest": manifest})
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _process(args) -> None:
    from . import bundle, download, lyrics, melody, separate, span

    os.environ["PATH"] = download.ffmpeg_dir() + os.pathsep + os.environ.get("PATH", "")
    work = Path(tempfile.mkdtemp(prefix="utabako-"))
    try:
        # ---- 1. get the audio (and picture)
        progress.report("download", 0.0, "Reading video details")
        video: Path | None = None
        captions: dict[str, str] = {}
        video_language: str | None = None
        cover = work / "cover.jpg"
        if args.url:
            info = download.fetch_info(args.url)
            guess = download.guess_song(info)
            title, artist = args.title or guess.title, args.artist or guess.artist
            song_id = info.get("id") or hashlib.sha1(args.url.encode()).hexdigest()[:11]
            source = {"kind": "youtube", "url": info.get("webpage_url") or args.url, "videoId": info.get("id")}
            media = download.download(
                args.url, work, lambda f: progress.report("download", 0.05 + 0.85 * f, "Downloading")
            )
            download.fetch_cover(info.get("thumbnail"), cover)
            # Captions someone uploaded with the video, in case the lyrics database has no times for this song.
            captions = download.fetch_captions(args.url, info, work)
            video_language = info.get("language")
            video = work / "video.mp4"
            try:
                download.run_ffmpeg("-i", str(media), "-an", "-c:v", "copy", "-movflags", "+faststart", str(video))
            except RuntimeError:
                video = None  # audio-only source
        else:
            media = Path(args.input_file).expanduser()
            if not media.exists():
                raise RuntimeError(f"File not found: {media}")
            title, artist = args.title or media.stem, args.artist or ""
            song_id = hashlib.sha1(media.read_bytes()).hexdigest()[:11]
            source = {"kind": "file", "name": media.name}

        mix = work / "mix.wav"
        download.run_ffmpeg("-i", str(media), "-vn", "-ac", "2", "-ar", str(separate.SAMPLE_RATE), str(mix))
        progress.report("download", 1.0, None)

        # ---- 2. split singer from band
        progress.report("separate", 0.0, "Removing vocals")
        vocals_wav, backing_wav = work / "vocals.wav", work / "instrumental.wav"
        separate.separate(mix, vocals_wav, backing_wav, lambda f: progress.report("separate", f * 0.95, "Removing vocals"))
        vocals, backing = work / "vocals.m4a", work / "instrumental.m4a"
        download.run_ffmpeg("-i", str(backing_wav), "-c:a", "aac", "-b:a", "192k", str(backing))
        download.run_ffmpeg("-i", str(vocals_wav), "-c:a", "aac", "-b:a", "128k", str(vocals))
        progress.report("separate", 1.0, None)

        # ---- 3. melody
        progress.report("melody", 0.0, "Mapping the melody")
        times, midi = melody.track_pitch(vocals_wav)
        notes = melody.tame_octaves(melody.notes_from_pitch(times, midi))
        spans = melody.voiced_spans(times, midi)
        duration = float(len(midi) * melody.HOP_SECONDS)
        progress.report("melody", 1.0, None)

        # ---- 4. lyrics, and which part of the recording is the song
        music = None
        try:
            music = span.music_span(span.loudness(backing_wav))
        except Exception as error:  # the song is still a song without knowing where its music starts
            print(f"could not measure where the music starts: {error}")
        lyric_data = lyrics.build(
            vocals_wav,
            title,
            artist,
            duration,
            spans,
            lambda f, message: progress.report("lyrics", f, message),
            use_whisper=not args.no_whisper,
            music=music,
            captions=captions,
            video_language=video_language,
        )
        whole = lyric_data.pop("span", None)

        # The lyrics database knows the song's proper name; a video title is a guess.
        if not args.title and lyric_data.get("matchedTitle"):
            title = lyric_data["matchedTitle"]
            artist = lyric_data.get("matchedArtist") or artist
        lyric_data.pop("matchedTitle", None)
        lyric_data.pop("matchedArtist", None)

        # ---- 5. one file
        progress.report("package", 0.0, "Saving song")
        path, manifest = bundle.write_song(
            Path(args.out_dir).expanduser(),
            song_id=song_id,
            title=title,
            artist=artist,
            duration=duration,
            source=source,
            melody=melody.summarise(notes),
            lyrics=lyric_data,
            files={"instrumental": backing, "vocals": vocals, "video": video, "cover": cover},
            span=whole,
        )
        progress.report("package", 1.0, None)
        progress.emit({"type": "done", "path": str(path), "manifest": manifest})
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(prog="utabako_pipeline")
    commands = parser.add_subparsers(dest="command", required=True)

    info = commands.add_parser("info")
    info.add_argument("--url", required=True)
    info.set_defaults(run=_info)

    search = commands.add_parser("search")
    search.add_argument("--query", required=True)
    search.add_argument("--limit", type=int, default=8)
    search.set_defaults(run=_search)

    furigana = commands.add_parser("furigana")
    furigana.add_argument("--song", required=True)
    furigana.set_defaults(run=_furigana)

    shift = commands.add_parser("shift")
    shift.add_argument("--dir", required=True)
    shift.add_argument("--semitones", type=int, required=True)
    shift.set_defaults(run=_shift)

    retime = commands.add_parser("retime")
    retime.add_argument("--song", required=True)
    retime.set_defaults(run=_retime)

    edit = commands.add_parser("edit")
    edit.add_argument("--song", required=True)
    edit.add_argument("--changes", required=True, help="a JSON file with the edited lines, notes and span")
    edit.set_defaults(run=_edit)

    process = commands.add_parser("process")
    origin = process.add_mutually_exclusive_group(required=True)
    origin.add_argument("--url")
    origin.add_argument("--input-file")
    process.add_argument("--out-dir", required=True)
    process.add_argument("--title")
    process.add_argument("--artist")
    process.add_argument("--no-whisper", action="store_true", help="skip word alignment and transcription")
    process.set_defaults(run=_process)

    args = parser.parse_args()
    progress.claim_stdout()
    if args.run is _process:
        progress.be_gentle()
    try:
        args.run(args)
        return 0
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        progress.emit({"type": "error", "message": str(error)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
