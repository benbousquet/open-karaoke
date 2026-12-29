"""Which part of a video is the song.

A music video often opens with something that is not the song: a scene, a
title card, a few seconds of street noise. Sung along to, that is dead time
before the first note. Nothing is cut out of the file. The song's span is
written into its manifest, and the player starts and stops there.

Two things can say where the song is:

- The lyrics database. Its lines were timed against the song as released, so
  once we know how far our recording is behind it (see
  `lyrics.settle_line_times`), we know where the released track begins in the
  video, and where it ends.
- The music itself. Without database timing, the song cannot begin before the
  backing track does. This is the weaker of the two: a song that opens with a
  quiet piano looks, by loudness alone, like one that has not started.

Either way the span never begins later than a short run-up before the first
lyric, so no line is ever cut off.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

# Loudness is measured in steps this long (seconds).
HOP_SECONDS = 0.5
# Quieter than this share of the song's usual level is not the song playing.
QUIET_SHARE = 0.12
# The music has begun once it has stayed above that for this long.
RUN_SECONDS = 4.0
# An opening or an ending shorter than this is not worth skipping.
MIN_CUT_SECONDS = 5.0
# The song starts at least this long before its first lyric: a run-up.
LEAD_IN_SECONDS = 3.0
# ...and runs at least this long after its last.
LEAD_OUT_SECONDS = 2.0

Span = tuple[float, float]


def loudness(media: Path, ffmpeg: str = "ffmpeg") -> list[float]:
    """How loud a recording is, one value per HOP_SECONDS."""
    import numpy as np

    rate = 8000
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", str(media), "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    samples = np.frombuffer(raw, dtype=np.float32)
    size = int(rate * HOP_SECONDS)
    count = len(samples) // size
    if count == 0:
        return []
    frames = samples[: count * size].reshape(count, size).astype(np.float64)
    return [float(value) for value in np.sqrt((frames**2).mean(axis=1))]


def music_span(levels: list[float], hop: float = HOP_SECONDS) -> Span | None:
    """Where the music starts and where it stops, in seconds; None if that cannot be told."""
    if len(levels) < int(20 / hop):
        return None
    middle = sorted(levels[len(levels) // 5 : len(levels) * 4 // 5])
    usual = middle[len(middle) // 2]
    if usual <= 0:
        return None
    playing = [level > QUIET_SHARE * usual for level in levels]
    run = int(RUN_SECONDS / hop)
    start = next((i for i in range(len(playing) - run + 1) if all(playing[i : i + run])), None)
    if start is None:
        return None
    stop = next(i for i in range(len(playing), run - 1, -1) if all(playing[i - run : i]))
    return start * hop, stop * hop


def song_span(
    duration: float,
    *,
    first_line: float | None,
    last_line: float | None,
    offset: float | None = None,
    released_length: float | None = None,
    music: Span | None = None,
) -> Span | None:
    """The part of a recording `duration` seconds long that is the song; None if that is all of it.

    `offset` is how far the lyrics database's recording starts into ours, and
    `released_length` how long that recording is. With both, they decide.
    Without, the start of the `music` decides where the song begins, and the
    recording is played to its end.
    """
    start, end = 0.0, duration
    if offset is not None and released_length:
        start, end = offset, offset + released_length
    elif music is not None:
        start = music[0]
    # Never into the lyrics, and never without a run-up to the first of them.
    if first_line is not None:
        start = min(start, first_line - LEAD_IN_SECONDS)
    if last_line is not None:
        end = max(end, last_line + LEAD_OUT_SECONDS)
    start = start if start >= MIN_CUT_SECONDS else 0.0
    end = end if duration - end >= MIN_CUT_SECONDS else duration
    if start == 0.0 and end == duration:
        return None
    return round(start, 2), round(end, 2)
