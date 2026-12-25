"""Turning the isolated vocal into the note bars a singer follows."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

HOP_SECONDS = 512 / 22050


@dataclass
class Note:
    start: float
    duration: float
    pitch: int  # MIDI note number, 60 = middle C

    def to_json(self) -> dict:
        return {"t": round(self.start, 3), "d": round(self.duration, 3), "p": self.pitch}


def hz_to_midi(hz: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        return 69 + 12 * np.log2(hz / 440.0)


def track_pitch(vocals_wav: Path) -> tuple[np.ndarray, np.ndarray]:
    """Return (frame times, MIDI pitch per frame); pitch is NaN where nobody sings."""
    import librosa

    y, sr = librosa.load(str(vocals_wav), sr=22050, mono=True)
    f0, voiced, _prob = librosa.pyin(
        y,
        fmin=librosa.note_to_hz("C2"),
        fmax=librosa.note_to_hz("C6"),
        sr=sr,
        frame_length=2048,
        hop_length=512,
    )
    # Vocal removal leaves faint ghosts of the band. Ignore anything much
    # quieter than the singer's normal level so those don't become notes.
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512)[0][: len(f0)]
    loud = np.percentile(rms, 95) if rms.size else 0.0
    quiet = rms < loud * 0.05

    midi = hz_to_midi(f0)
    midi[~voiced | quiet | ~np.isfinite(midi)] = np.nan
    times = librosa.times_like(f0, sr=sr, hop_length=512)
    return times, midi


def _median_smooth(midi: np.ndarray, width: int = 5) -> np.ndarray:
    """Running median that ignores NaNs. Irons out vibrato and one-frame glitches."""
    half = width // 2
    out = np.full_like(midi, np.nan)
    for i in range(len(midi)):
        if np.isnan(midi[i]):
            continue
        window = midi[max(0, i - half) : i + half + 1]
        out[i] = np.nanmedian(window)
    return out


def notes_from_pitch(
    times: np.ndarray,
    midi: np.ndarray,
    *,
    min_duration: float = 0.12,
    max_gap: float = 0.09,
    split_semitones: float = 0.8,
) -> list[Note]:
    """Group a wobbly pitch curve into flat note bars.

    A new bar starts when the singer goes quiet for longer than `max_gap`
    or moves more than `split_semitones` away from the bar's running pitch.
    """
    if len(times) == 0:
        return []
    hop = float(times[1] - times[0]) if len(times) > 1 else HOP_SECONDS
    smooth = _median_smooth(np.asarray(midi, dtype=float))

    raw: list[tuple[float, float, list[float]]] = []  # start, end, pitches
    current: list[float] = []
    start = last = 0.0

    def close() -> None:
        if current:
            raw.append((start, last + hop, list(current)))
            current.clear()

    for t, p in zip(times, smooth):
        if np.isnan(p):
            if current and t - last > max_gap:
                close()
            continue
        if current and abs(p - float(np.median(current))) > split_semitones:
            close()
        if not current:
            start = float(t)
        current.append(float(p))
        last = float(t)
    close()

    notes = [Note(s, e - s, int(round(float(np.median(ps))))) for s, e, ps in raw]

    merged: list[Note] = []
    for note in notes:
        prev = merged[-1] if merged else None
        if prev and prev.pitch == note.pitch and note.start - (prev.start + prev.duration) <= max_gap:
            prev.duration = note.start + note.duration - prev.start
        else:
            merged.append(note)
    return [n for n in merged if n.duration >= min_duration]


def tame_octaves(notes: list[Note], window: float = 4.0, limit: int = 9) -> list[Note]:
    """Move notes that sit far from their neighbours by whole octaves.

    Pitch trackers sometimes land an octave off, and backing voices leak in
    at other registers. Scoring ignores octaves, so this changes nothing about
    what counts as right; it only keeps the bars on screen from leaping about.
    Real leaps smaller than `limit` semitones are left alone.
    """
    if len(notes) < 3:
        return notes
    centres = np.array([n.start + n.duration / 2 for n in notes])
    pitches = np.array([n.pitch for n in notes], dtype=float)
    weights = np.array([n.duration for n in notes])
    tamed: list[Note] = []
    for index, note in enumerate(notes):
        near = np.abs(centres - centres[index]) <= window
        near[index] = False
        if not near.any():
            tamed.append(note)
            continue
        order = np.argsort(pitches[near])
        cumulative = np.cumsum(weights[near][order])
        local = pitches[near][order][np.searchsorted(cumulative, cumulative[-1] / 2)]
        pitch = note.pitch
        if abs(pitch - local) > limit:
            pitch = int(pitch - 12 * round((pitch - local) / 12))
        tamed.append(Note(note.start, note.duration, pitch))
    return tamed


def voiced_spans(times: np.ndarray, midi: np.ndarray, max_gap: float = 0.25) -> list[tuple[float, float]]:
    """Stretches of time where somebody is singing. Used to time lyrics."""
    spans: list[tuple[float, float]] = []
    for t, p in zip(times, midi):
        if np.isnan(p):
            continue
        t = float(t)
        if spans and t - spans[-1][1] <= max_gap:
            spans[-1] = (spans[-1][0], t)
        else:
            spans.append((t, t))
    return spans


def summarise(notes: list[Note]) -> dict:
    if not notes:
        return {"notes": [], "low": 55, "high": 72}
    pitches = [n.pitch for n in notes]
    return {
        "notes": [n.to_json() for n in notes],
        "low": int(np.percentile(pitches, 1)),
        "high": int(np.percentile(pitches, 99)),
    }
