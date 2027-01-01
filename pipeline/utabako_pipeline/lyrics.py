"""Finding lyrics and giving every word a start time.

Three sources of timing, best first:

1. Looked-up lyrics that already carry a time per line (LRC format), with
   Whisper placing the words inside each line.
2. Looked-up plain lyrics, with Whisper placing everything.
3. No lyrics found: Whisper transcribes the vocal track itself.

When Whisper disagrees with a line's known start time, or isn't available,
words are spread evenly across the part of the line where someone is singing.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

from .download import USER_AGENT

LRCLIB = "https://lrclib.net/api"
WHISPER_MODEL = os.environ.get("UTABAKO_WHISPER_MODEL", "small")

# A looked-up recording must match the video's length this closely for its
# line times to be trusted. Music videos often have intros the album cut lacks.
SYNC_DURATION_TOLERANCE = 2.5
# How far Whisper may place a line from its known start before we overrule it.
ALIGN_TRUST_SECONDS = 1.2

Span = tuple[float, float]


@dataclass
class Word:
    start: float
    duration: float
    text: str

    def to_json(self) -> dict:
        return {"t": round(self.start, 3), "d": round(max(self.duration, 0.0), 3), "text": self.text}


@dataclass
class Line:
    words: list[Word]

    @property
    def start(self) -> float:
        return self.words[0].start

    @property
    def end(self) -> float:
        last = self.words[-1]
        return last.start + last.duration

    def to_json(self) -> dict:
        return {
            "start": round(self.start, 3),
            "end": round(self.end, 3),
            "words": [w.to_json() for w in self.words],
        }


@dataclass
class Found:
    """What the lyrics lookup returned."""

    lines: list[str]
    starts: list[float] | None = None  # one per line when timing is trusted
    bounds: list[float] = field(default_factory=list)  # every timestamp, incl. blank lines
    # The database's line times as given, and whether its recording is the
    # same length as ours. `starts` and `bounds` are settled from these once
    # we know how the two recordings line up (see `settle_line_times`).
    raw_starts: list[float] | None = None
    raw_bounds: list[float] = field(default_factory=list)
    same_length: bool = False
    # How long the database's recording is, in seconds, when it says.
    duration: float | None = None
    # The database's own names for the song, set only when the recording's
    # length matches ours closely enough to be sure it is the same song.
    title: str | None = None
    artist: str | None = None
    # True when the times were made against this very recording (the video's
    # own captions), not another one of the same song.
    this_recording: bool = False


# ---------------------------------------------------------------- text helpers

_CJK = r"\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af"
_UNIT = re.compile(rf"[{_CJK}][^\w\s{_CJK}]*\s*|[^\s{_CJK}]+\s*")
_LRC_TAG = re.compile(r"\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]")


def split_units(text: str) -> list[str]:
    """Split a lyric line into the pieces that light up one at a time.

    Words for spaced languages, single characters for Japanese, Chinese and
    Korean. Trailing spaces and punctuation stay attached to their piece.
    """
    return _UNIT.findall(text.strip())


def guess_language(lines: list[str]) -> str | None:
    text = "".join(lines)
    if re.search(r"[\u3040-\u30ff]", text):
        return "ja"
    if re.search(r"[\uac00-\ud7af]", text):
        return "ko"
    if re.search(r"[\u4e00-\u9fff]", text):
        return "zh"
    return None


def parse_lrc(text: str) -> list[tuple[float, str]]:
    """Parse LRC text into (seconds, line) pairs, sorted by time."""
    entries: list[tuple[float, str]] = []
    for raw in text.splitlines():
        tags = list(_LRC_TAG.finditer(raw))
        if not tags:
            continue
        content = raw[tags[-1].end() :].strip()
        for tag in tags:
            seconds = int(tag.group(1)) * 60 + float(tag.group(2).replace(":", "."))
            entries.append((seconds, content))
    return sorted(entries, key=lambda e: e[0])


# ---------------------------------------------------------------- lookup

def _get_json(path: str, params: dict[str, str]):
    url = f"{LRCLIB}/{path}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise


def choose_record(records: list[dict], duration: float | None) -> dict | None:
    """Pick the best lookup result: timed lyrics of the right length win."""

    def rank(record: dict) -> tuple:
        gap = abs((record.get("duration") or 0) - duration) if duration else 0.0
        timed = bool(record.get("syncedLyrics")) and gap <= SYNC_DURATION_TOLERANCE
        has_text = bool(record.get("syncedLyrics") or record.get("plainLyrics"))
        return (not has_text, not timed, gap)

    usable = [r for r in records if r and not r.get("instrumental")]
    return min(usable, key=rank) if usable else None


def lookup(title: str, artist: str, duration: float | None) -> Found | None:
    """Search LRCLIB (a free, open lyrics database) for this song.

    Video titles are ambiguous ("Artist - Song" or "Song - Artist"?), so we
    ask a few different ways and stop at the first that returns anything.
    """
    attempts: list[tuple[str, dict[str, str]]] = []
    if duration and artist:
        attempts.append(("get", {"track_name": title, "artist_name": artist, "duration": str(round(duration))}))
    if artist:
        attempts.append(("search", {"track_name": title, "artist_name": artist}))
        attempts.append(("search", {"track_name": artist, "artist_name": title}))
    attempts.append(("search", {"q": f"{title} {artist}".strip()}))
    attempts.append(("search", {"track_name": title}))

    record = None
    try:
        for path, params in attempts:
            answer = _get_json(path, params)
            records = answer if isinstance(answer, list) else [answer] if answer else []
            record = choose_record(records, duration)
            if record:
                break
    except Exception:
        return None
    if not record:
        return None

    gap = abs((record.get("duration") or 0) - duration) if duration else 0.0
    same_recording = bool(duration) and gap <= SYNC_DURATION_TOLERANCE
    names = {"title": record.get("trackName"), "artist": record.get("artistName")} if same_recording else {}

    if record.get("syncedLyrics"):
        entries = parse_lrc(record["syncedLyrics"])
        sung = [(t, text) for t, text in entries if text]
        if sung:
            trusted = same_recording or not duration
            return Found(
                lines=[text for _, text in sung],
                starts=[t for t, _ in sung] if trusted else None,
                bounds=[t for t, _ in entries] if trusted else [],
                raw_starts=[t for t, _ in sung],
                raw_bounds=[t for t, _ in entries],
                same_length=trusted,
                duration=float(record["duration"]) if record.get("duration") else None,
                **names,
            )
    plain = [line.strip() for line in (record.get("plainLyrics") or "").splitlines() if line.strip()]
    return Found(lines=plain, **names) if plain else None


# ---------------------------------------------------------------- captions uploaded with the video

# A caption track needs at least this many lines to be taken for a song's lyrics.
FEWEST_CAPTION_LINES = 6
# This share of the captions must be on screen while someone is singing. (The
# rest of the test, that they account for half the singing, is LEAST_COVERAGE.)
CAPTIONS_ON_SINGING = 0.7
# With plain lyrics from the database to compare with, this share of the captions' words must be in them.
CAPTIONS_LIKE_LYRICS = 0.5
# A caption is not counted as on screen for longer than this: many stay up through the break after a line.
LONGEST_CAPTION_SECONDS = 12.0
# Captions come up a little before their line is sung. They are moved by no more than this to meet the voice:
# they were timed against this very video, so a larger disagreement is Whisper's mistake, not theirs.
MOST_CAPTION_SHIFT = 1.0
# A pause this long between two captions is marked, so the line before it is not stretched across it.
CAPTION_GAP_SECONDS = 0.3

Cue = tuple[float, float, str]

_VTT_TIME = r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})"
_VTT_CUE = re.compile(rf"^\s*{_VTT_TIME}\s+-->\s+{_VTT_TIME}")
_CAPTION_TAG = re.compile(r"<[^>]*>")
# What a caption says about the sound instead of the words: [Music], (applause), ［音楽］ and the like.
_SOUND_WORDS = r"music|musik|musique|m[uú]sica|applause|laughter|laughs|cheering|instrumental|intro|outro|interlude|chorus|verse(?:\s*\d+)?|bridge|音楽|拍手|間奏|前奏"
_SQUARE_NOTE = re.compile(r"[\[［【][^\]］】]*[\]］】]")
_ROUND_NOTE = re.compile(rf"[(（]\s*(?:{_SOUND_WORDS})\s*[)）]", re.IGNORECASE)
_NOTE_SIGNS = re.compile(r"[♪♫♬♩🎵🎶]+")
_SPEAKER = re.compile(r"^(?:>>+\s*|[-–—]\s+)")
_LETTERS = re.compile(rf"[^\W\d_]|[{_CJK}]")


def _vtt_seconds(hours: str | None, minutes: str, seconds: str, millis: str) -> float:
    return int(hours or 0) * 3600 + int(minutes) * 60 + int(seconds) + int(millis) / 1000


def clean_caption(text: str) -> str:
    """A caption's words as a lyric line: no markup, no musical notes, no notes about the sound."""
    import html

    parts = []
    for raw in text.splitlines():
        line = html.unescape(_CAPTION_TAG.sub("", raw)).replace("\u200b", "").replace("\xa0", " ")
        line = _ROUND_NOTE.sub(" ", _SQUARE_NOTE.sub(" ", _NOTE_SIGNS.sub(" ", line)))
        line = _SPEAKER.sub("", line.strip())
        line = re.sub(r"\s+", " ", line).strip(" ~〜-–—")
        if _LETTERS.search(line):
            parts.append(line)
    return " ".join(parts)


def parse_vtt(text: str) -> list[Cue]:
    """Parse WebVTT captions into (start, end, words) in order. A cue with nothing to sing has empty words."""
    cues: list[Cue] = []
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    index = 0
    while index < len(lines):
        match = _VTT_CUE.match(lines[index])
        index += 1
        if not match:
            continue
        start, end = _vtt_seconds(*match.groups()[:4]), _vtt_seconds(*match.groups()[4:])
        body = []
        while index < len(lines) and lines[index].strip():
            body.append(lines[index])
            index += 1
        if end > start:
            cues.append((start, end, clean_caption("\n".join(body))))
    cues.sort(key=lambda cue: cue[0])
    # The same words twice running are one line shown in two pieces.
    merged: list[Cue] = []
    for start, end, words in cues:
        if merged and words and merged[-1][2] == words and start - merged[-1][1] <= CAPTION_GAP_SECONDS:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]), words)
        else:
            merged.append((start, end, words))
    return merged


def _family(language: str | None) -> str:
    """A language code with its variants folded together: en-GB is en, and the Chinese ones are one family."""
    base = (language or "").split("-")[0].split("_")[0].lower()
    return "zh" if base in ("zh", "yue", "cmn", "wuu") else base


def _caption_units(text: str) -> set[str]:
    return {re.sub(r"[^\w]", "", unit).lower() for unit in split_units(text)} - {""}


def captions_are_lyrics(cues: list[Cue], spans: list[Span], plain: list[str] | None = None) -> bool:
    """Whether a caption track is this song's words, going by when it is on screen (and the lyrics, if known).

    Captions can be a translation, the artist talking about the song, or only
    the spoken parts of a video. The song's lyrics are on screen while someone
    is singing, and between them account for most of the singing.
    """
    sung_cues = [cue for cue in cues if cue[2]]
    if len(sung_cues) < FEWEST_CAPTION_LINES:
        return False
    shown = [(start, min(end, start + LONGEST_CAPTION_SECONDS)) for start, end, _ in sung_cues]
    sung = sum(end - start for start, end in spans)
    if sung > 0:
        over_singing = sum(1 for start, end in shown if any(a < end and b > start for a, b in spans))
        if over_singing / len(shown) < CAPTIONS_ON_SINGING:
            return False
        covered = sum(max(0.0, min(end, b) - max(start, a)) for start, end in shown for a, b in spans)
        if covered / sung < LEAST_COVERAGE:
            return False
    if plain:
        known = _caption_units(" ".join(plain))
        said = [unit for _, _, words in sung_cues for unit in _caption_units(words)]
        if said and sum(1 for unit in said if unit in known) / len(said) < CAPTIONS_LIKE_LYRICS:
            return False
    return True


def from_captions(
    tracks: dict[str, str],
    spans: list[Span],
    sung_language: str | None = None,
    video_language: str | None = None,
    plain: list[str] | None = None,
) -> tuple[Found, str] | None:
    """Lyrics with a time for each line, taken from the captions uploaded with the video.

    `tracks` is WebVTT text by language. A track is used only if it passes
    `captions_are_lyrics`, and is in the language being sung: the one Whisper
    heard (`sung_language`), failing that the one the video says it is in,
    failing that the only track there is. With the database's plain lyrics to
    compare with (`plain`), matching them is what says it is the right language.
    Returns the lyrics and the track's language, or None.
    """
    wanted = _family(sung_language) or _family(video_language)
    for language, text in tracks.items():
        if not plain:
            if wanted and _family(language) != wanted:
                continue
            if not wanted and len(tracks) > 1:
                continue
        try:
            cues = parse_vtt(text)
        except Exception:
            continue
        if not captions_are_lyrics(cues, spans, plain):
            continue
        sung = [(start, words) for start, _, words in cues if words]
        marks = {start for start, _, _ in cues}
        # Where a caption leaves the screen before the next arrives, the line is over.
        for (_, end, _), (following, _, _) in zip(cues, cues[1:] + [(float("inf"), 0.0, "")]):
            if following - end > CAPTION_GAP_SECONDS:
                marks.add(end)
        bounds = sorted(marks)
        starts = [start for start, _ in sung]
        found = Found(
            lines=[words for _, words in sung],
            starts=list(starts),
            bounds=list(bounds),
            raw_starts=list(starts),
            raw_bounds=list(bounds),
            same_length=True,
            this_recording=True,
        )
        return found, language
    return None


# ---------------------------------------------------------------- timing without Whisper

def sung_end(start: float, limit: float, spans: list[Span]) -> float:
    """Where singing stops inside the window [start, limit)."""
    end = None
    for span_start, span_end in spans:
        if span_end <= start or span_start >= limit:
            continue
        end = min(span_end, limit) if end is None else max(end, min(span_end, limit))
    if end is None or end - start < 0.4:
        end = limit
    return min(end, start + 20.0)


# ---------------------------------------------------------------- where singing begins

# A phrase begins where a voice comes in after at least this much quiet...
PHRASE_QUIET_SECONDS = 0.6
# ...and then carries on at least this long: a click or a breath is not a phrase.
PHRASE_LEAST_SECONDS = 0.25
# A word lights up this long before its note is heard, because its consonant comes first.
LINE_LEAD_SECONDS = 0.08
# Two clues about where a line begins agree if they are this close together.
AGREE_SECONDS = 0.35
# How far from where a line was expected its singing is looked for.
SEARCH_SECONDS = 0.9


def phrase_starts(spans: list[Span]) -> list[float]:
    """The moments a voice comes in after a silence: where a sung line can begin."""
    starts: list[float] = []
    previous_end = None
    for start, end in spans:
        if end - start >= PHRASE_LEAST_SECONDS and (previous_end is None or start - previous_end >= PHRASE_QUIET_SECONDS):
            starts.append(start)
        previous_end = end
    return starts


def _nearest(times: list[float], target: float, within: float) -> float | None:
    if not times:
        return None
    best = min(times, key=lambda t: abs(t - target))
    return best if abs(best - target) <= within else None


def _hears(first: Word, phrase: float) -> bool:
    """Whether Whisper's first word of a line sits where that phrase begins.

    Either it starts there, or it was stretched back over the silence before
    the phrase (Whisper does this to the first word after a pause) and the
    phrase begins inside it.
    """
    if abs(first.start - phrase) <= AGREE_SECONDS:
        return True
    return first.start < phrase < first.start + first.duration - MIN_WORD_SECONDS


def heard_start(expected: float, first: Word | None, phrases: list[float]) -> float | None:
    """Where the singing itself says a line begins, or None if it does not say.

    Three clues bear on a line's start: the lyrics database, Whisper, and the
    moment a voice is heard to come in. The last is the only one measured
    rather than judged, but a voice coming in may be a backing singer, so it
    is believed only when one of the other two agrees with it.
    """
    phrase = _nearest(phrases, expected, SEARCH_SECONDS)
    if phrase is None:
        return None
    agreed = (first is not None and _hears(first, phrase)) or abs(expected - phrase) <= AGREE_SECONDS
    if not agreed:
        return None
    start = phrase - LINE_LEAD_SECONDS
    # Closer than a tenth of a second is no disagreement at all.
    return None if abs(start - expected) <= 0.1 else start


def spread_words(text: str, start: float, end: float) -> list[Word]:
    """Share a line's time between its pieces, longer pieces getting more."""
    units = split_units(text)
    if not units:
        return []
    weights = [max(len(u.strip()), 1) for u in units]
    total = sum(weights)
    span = max(end - start, 0.05 * len(units))
    words, cursor = [], start
    for unit, weight in zip(units, weights):
        length = span * weight / total
        words.append(Word(cursor, length, unit))
        cursor += length
    return words


# ---------------------------------------------------------------- Whisper

def _load_audio(vocals_wav: Path):
    import librosa

    audio, _ = librosa.load(str(vocals_wav), sr=16000, mono=True)
    return audio


def _load_model():
    import stable_whisper

    return stable_whisper.load_model(WHISPER_MODEL, device="cpu")


def _detect_language(model, audio, spans: list[Span]) -> str:
    """Ask Whisper what language is sung, listening from the first vocal entry."""
    try:
        import torch
        import whisper

        offset = int(max(spans[0][0] - 1.0, 0) * 16000) if spans else 0
        clip = whisper.pad_or_trim(torch.from_numpy(audio[offset:]))
        mel = whisper.log_mel_spectrogram(clip, n_mels=model.dims.n_mels)
        _, probabilities = model.detect_language(mel)
        return max(probabilities, key=probabilities.get)
    except Exception:
        return "en"


def _display_words(timed) -> list[Word]:
    """Convert Whisper's ' word' (space in front) to 'word ' (space behind)."""
    words: list[Word] = []
    for index, item in enumerate(timed):
        text = item.word.strip()
        if not text:
            continue
        following = timed[index + 1].word if index + 1 < len(timed) else ""
        if following.startswith(" "):
            text += " "
        words.append(Word(float(item.start), float(item.end) - float(item.start), text))
    return words


def assign_words_to_lines(lines: list[str], timed: list) -> list[list]:
    """Deal a flat list of timed words back out to the lines they came from.

    Counts visible characters, so it works even if the aligner merged or split
    lines differently than the lyrics sheet did.
    """
    groups: list[list] = []
    cursor = 0
    for line in lines:
        target = len(re.sub(r"\s", "", line))
        taken, count = [], 0
        while cursor < len(timed) and count < target:
            word = timed[cursor]
            count += len(re.sub(r"\s", "", word.word))
            taken.append(word)
            cursor += 1
        groups.append(taken)
    return groups


def _well_timed(words: list[Word]) -> bool:
    """Whisper marks words it could not place with near-zero length."""
    if not words:
        return False
    stuck = sum(1 for w in words if w.duration < 0.02)
    return stuck / len(words) < 0.4


def sung_language(vocals_wav: Path, spans: list[Span]) -> str:
    """The language Whisper hears being sung."""
    return _detect_language(_load_model(), _load_audio(vocals_wav), spans)


def align(vocals_wav: Path, lines: list[str], language: str | None, spans: list[Span]):
    """Place known lyrics onto the vocal track. Returns (per-line words, language)."""
    model = _load_model()
    audio = _load_audio(vocals_wav)
    language = language or _detect_language(model, audio, spans)
    result = model.align(audio, "\n".join(lines), language=language, original_split=True, verbose=None)
    groups = assign_words_to_lines(lines, result.all_words())
    return [_display_words(group) for group in groups], language


def transcribe(vocals_wav: Path, spans: list[Span]) -> tuple[list[Line], str]:
    """Last resort: have Whisper write the lyrics down itself."""
    model = _load_model()
    audio = _load_audio(vocals_wav)
    language = _detect_language(model, audio, spans)
    result = model.transcribe(audio, language=language, vad=False, verbose=None)
    lines = []
    for segment in result.segments:
        words = _display_words(segment.words)
        if words:
            lines.append(Line(words))
    return lines, language


# ---------------------------------------------------------------- putting it together

# Whisper tends to place a line a little after a person would mark it.
WHISPER_LATENESS = 0.15
# Offsets smaller than this are left alone: the hand timing is better than our estimate.
MIN_OFFSET_SECONDS = 0.3
# The per-line offsets must agree this closely for one overall offset to be believed.
MAX_OFFSET_SPREAD = 0.6
# No single word is shown as lasting longer than this.
MAX_WORD_SECONDS = 4.0


def _agreed_offset(deltas: list[float], needed: float) -> float | None:
    """The offset most of `deltas` agree on, if enough of them do."""
    if len(deltas) < needed:
        return None
    deltas = sorted(deltas)
    offset = deltas[len(deltas) // 2]
    spread = sorted(abs(d - offset) for d in deltas)[len(deltas) // 2]
    return offset if spread <= MAX_OFFSET_SPREAD else None


# An offset may exceed what the two recordings' lengths allow by this much before it needs proving.
OFFSET_SLACK_SECONDS = 4.0


def _misplaced(found: Found, spans: list[Span], music_start: float | None, shift: float) -> int:
    """How many lines an offset would put where nobody can be singing them.

    That is: over silence, or before the music has begun.
    """
    marks = sorted(found.raw_bounds)
    count = 0
    for raw in found.raw_starts or []:
        start = raw + shift
        following = next((mark + shift for mark in marks if mark + shift > start + 0.05), start + 4.0)
        end = min(following, start + 4.0)
        if music_start is not None and start < music_start - 1.0:
            count += 1
        elif not any(span_start < end and span_end > start for span_start, span_end in spans):
            count += 1
    return count


def _voiced_offset(starts: list[float], phrases: list[float], low: float, high: float) -> tuple[float, int]:
    """The offset between `low` and `high` that puts the most lines where a voice comes in, and how many.

    Among offsets that match as many lines, the one that puts them closest.
    """
    best, most, least = 0.0, -1, 0.0
    for step in range(int(round((high - low) / 0.1)) + 1):
        offset = low + step * 0.1
        near = [abs(raw + offset - phrase) for raw in starts for phrase in [_nearest(phrases, raw + offset, 0.45)] if phrase is not None]
        apart = sum(near) / len(near) if near else 0.0
        if len(near) > most or (len(near) == most and apart < least):
            best, most, least = offset, len(near), apart
    return best, most


def _check_offset(
    found: Found, shift: float | None, spans: list[Span], phrases: list[float], duration: float | None, music_start: float | None
) -> float | None:
    """Doubt an offset that the two recordings' lengths cannot explain.

    If our recording is ten seconds longer than the database's, the database
    can be up to ten seconds ahead of it and no more. Whisper sometimes places
    every line of a repetitive song one line early or late, all agreeing with
    each other, which gives an offset well outside that. Such an offset is
    kept only if it fits the sound better than the best one inside: fewer
    lines over silence or before the music starts. That is the case for a
    video with a real opening, whose database entry was timed against the
    album track but filed under the video's length.
    """
    if shift is None or not found.duration or not duration or not found.raw_starts:
        return shift
    extra = duration - found.duration
    low, high = min(0.0, extra) - OFFSET_SLACK_SECONDS, max(0.0, extra) + OFFSET_SLACK_SECONDS
    if low <= shift <= high:
        return shift
    nearby, matched = _voiced_offset(found.raw_starts, phrases, low, high)
    nearby -= LINE_LEAD_SECONDS
    if _misplaced(found, spans, music_start, shift) < _misplaced(found, spans, music_start, nearby):
        return shift
    if matched >= max(4, 0.15 * len(found.lines)):
        print(f"an offset of {shift:+.2f} s does not fit recordings {extra:+.1f} s apart in length; the voice says {nearby:+.2f} s")
        return nearby
    return 0.0 if found.same_length else None


def _rescue_offset(found: Found, shift: float | None, spans: list[Span], phrases: list[float], music_start: float | None) -> float | None:
    """Look for another offset when the one in hand leaves many lines with nobody singing them.

    That happens when the video opens with something the database's recording
    does not have and Whisper could not place the lines to reveal it. Every
    offset from a little before to two minutes after is tried against where
    the voice comes in; the best is taken only if it rescues most of those lines.
    """
    starts = found.raw_starts or []
    base = shift if shift is not None else (0.0 if found.same_length else None)
    if base is None or not spans or len(starts) < 6:
        return shift
    stranded = _misplaced(found, spans, music_start, base)
    if stranded < max(3, 0.12 * len(starts)):
        return shift
    best, matched = _voiced_offset(starts, phrases, -20.0, 120.0)
    best -= LINE_LEAD_SECONDS
    if matched >= max(4, 0.15 * len(starts)) and _misplaced(found, spans, music_start, best) <= stranded / 2:
        print(f"{stranded} lines had nobody singing them; an offset of {best:+.2f} s puts the lyrics on the voice")
        return best
    return shift


# Offsets this far apart belong to different sections of the song, not to Whisper's wobble.
SECTION_APART_SECONDS = 2.0
# A section is believed once this many lines in a row agree on its offset.
SECTION_LINES = 3


def sections(found: Found, aligned: list[list[Word]] | None) -> list[tuple[int, float]]:
    """The song cut where the database's recording and ours part company.

    A music video is often a different edit from the album track: a verse
    shorter here, an interlude longer there. Up to the first such change every
    line is one offset from the database, and after it another. Whisper,
    placing the lines by ear, shows this as a run of lines that agree on one
    offset followed by a run that agree on a different one.

    Returns (first line, offset) for each section, in order: one entry when
    the two recordings are the same edit, none when Whisper has nothing
    consistent to say.
    """
    deltas = [
        placed[0].start - raw if _well_timed(placed) else None
        for raw, placed in zip(found.raw_starts or [], aligned or [])
    ]
    found_sections: list[tuple[int, list[float]]] = []
    index = 0
    while index < len(deltas):
        if deltas[index] is None:
            index += 1
            continue
        # A run starting here: the lines that follow, skipping the odd stray, as long as they agree with it.
        run = [deltas[index]]
        last = index
        misses = 0
        for later in range(index + 1, len(deltas)):
            delta = deltas[later]
            if delta is None:
                continue
            middle = sorted(run)[len(run) // 2]
            if abs(delta - middle) <= SECTION_APART_SECONDS / 2:
                run.append(delta)
                last = later
                misses = 0
            else:
                misses += 1
                if misses >= 2:
                    break
        if len(run) >= SECTION_LINES:
            found_sections.append((index, run))
            index = last + 1
        else:
            index += 1
    # Neighbouring runs on the same offset are one section seen twice.
    merged: list[tuple[int, list[float]]] = []
    for first, run in found_sections:
        middle = sorted(run)[len(run) // 2]
        if merged and abs(sorted(merged[-1][1])[len(merged[-1][1]) // 2] - middle) < SECTION_APART_SECONDS:
            merged[-1][1].extend(run)
        else:
            merged.append((first, list(run)))
    return [(first, sorted(run)[len(run) // 2]) for first, run in merged]


# The database's recording is at another speed if its lines slip this far against ours from one end of the song to the other.
DRIFT_SECONDS = 1.5


def drifts(found: Found, aligned: list[list[Word]] | None) -> bool:
    """Whether the database's lines slide steadily against ours: a recording at a different speed.

    Some entries are timed against a version a few per cent faster or slower.
    No offset fits such a song: whatever is right at the start is seconds out
    by the end. Its line times are then worse than none.
    """
    deltas = [placed[0].start - raw for raw, placed in zip(found.raw_starts or [], aligned or []) if _well_timed(placed)]
    if len(deltas) < 9:
        return False
    third = len(deltas) // 3
    middle = lambda values: sorted(values)[len(values) // 2]
    slipped = abs(middle(deltas[:third]) - middle(deltas[-third:]))
    if slipped <= DRIFT_SECONDS:
        return False
    # A slide, not a step: a different edit changes its offset all at once, between two lines.
    smooth = [middle(deltas[max(0, i - 1) : i + 2]) for i in range(len(deltas))]
    biggest_step = max(abs(b - a) for a, b in zip(smooth, smooth[1:]))
    return biggest_step < 0.6 * slipped


def settle_line_times(
    found: Found,
    aligned: list[list[Word]] | None,
    spans: list[Span] | None = None,
    duration: float | None = None,
    music_start: float | None = None,
) -> float | None:
    """Work out how the database's timing lines up with this recording.

    The database was timed against one particular recording. A music video of
    the same song often starts a second or more later, or has a longer intro,
    so every line would be early by the same amount. Whisper's alignment does
    not depend on the database's times, so comparing the two line by line
    reveals that offset: if most lines agree on it, all the database times
    are shifted by it. Returns the shift applied, or None if nothing was learnt.

    Whisper says roughly where each line is; the moment the voice comes in
    says exactly. So where enough lines begin after a silence, the offset is
    measured to those moments. Only without them is it measured to Whisper's
    own starts, less the little by which Whisper runs late.
    """
    if found.raw_starts is None:
        return None
    phrases = phrase_starts(spans or [])
    # A different edit: each section has its own offset, and Whisper's word for where the lines are is taken.
    # (`merge_timing` then puts each line on the voice, or on Whisper's start, as for any song.)
    # (Captions are of this recording: there is no other edit for them to be of.)
    parts = [] if found.this_recording else sections(found, aligned)
    if not found.same_length and drifts(found, aligned):
        print("the lyrics database's recording runs at a different speed; its line times are not used")
        found.starts, found.bounds = None, []
        return None
    if len(parts) > 1:
        def offset_at(index: int) -> float:
            return next(offset for first, offset in reversed(parts) if first <= index or first == parts[0][0])

        line_of = {raw: index for index, raw in enumerate(found.raw_starts)}
        found.starts = [raw + offset_at(index) for index, raw in enumerate(found.raw_starts)]
        # A break the database marks belongs to the section of the line before it.
        found.bounds = [
            mark + offset_at(line_of.get(mark, max((i for i, raw in enumerate(found.raw_starts) if raw <= mark), default=0)))
            for mark in found.raw_bounds
        ]
        print("this recording is a different edit from the database's: " + ", ".join(f"{offset:+.2f} s from line {first + 1}" for first, offset in parts))
        return parts[0][1]
    timed = [(raw, placed) for raw, placed in zip(found.raw_starts, aligned or []) if _well_timed(placed)]
    heard = [(raw, _nearest(phrases, placed[0].start, PHRASE_QUIET_SECONDS)) for raw, placed in timed]
    offset = _agreed_offset([phrase - raw for raw, phrase in heard if phrase is not None], max(4, 0.3 * len(found.lines)))
    lead = LINE_LEAD_SECONDS
    if offset is None:
        offset = _agreed_offset([placed[0].start - raw for raw, placed in timed], max(4, 0.4 * len(found.lines)))
        lead = WHISPER_LATENESS
    shift = _check_offset(found, offset - lead if offset is not None else None, spans or [], phrases, duration, music_start)
    shift = _rescue_offset(found, shift, spans or [], phrases, music_start)
    if found.this_recording and shift is not None and abs(shift) > MOST_CAPTION_SHIFT:
        shift = None
    if shift is not None:
        if abs(shift) < MIN_OFFSET_SECONDS:
            shift = 0.0
        found.starts = [t + shift for t in found.raw_starts]
        found.bounds = [t + shift for t in found.raw_bounds]
        return shift
    # Alignment told us nothing reliable: use the times as given only if the
    # two recordings are at least the same length.
    found.starts = list(found.raw_starts) if found.same_length else None
    found.bounds = list(found.raw_bounds) if found.same_length else []
    return None


MIN_WORD_SECONDS = 0.1
# With no better information, a word is given at most this long.
SPREAD_SECONDS_PER_UNIT = 0.7


def fit_to_slot(words: list[Word], start: float, limit: float) -> list[Word]:
    """Pin an aligned line to its known start and keep it inside its slot.

    Hand-timed line starts are reliable to a tenth of a second; Whisper's are
    not, especially over backing vocals. So the whole line is slid to begin at
    the known time, keeping Whisper's judgement of how the words sit relative
    to each other. If the line then runs past the start of the next line it
    is squeezed to fit, and no word is left with zero length.
    """
    shift = start - words[0].start
    moved = [Word(w.start + shift, w.duration, w.text) for w in words]
    end = moved[-1].start + moved[-1].duration
    room = max(limit - 0.05 - start, MIN_WORD_SECONDS * len(moved))
    scale = min(1.0, room / max(end - start, 1e-6))
    fitted = []
    for index, word in enumerate(moved):
        begin = start + (word.start - start) * scale
        following = start + (moved[index + 1].start - start) * scale if index + 1 < len(moved) else start + room
        length = min(max(word.duration * scale, MIN_WORD_SECONDS), max(following - begin, MIN_WORD_SECONDS), MAX_WORD_SECONDS)
        fitted.append(Word(begin, length, word.text))
    return fitted


# A first word Whisper makes longer than this has been stretched back over what came before: its start is not to be
# believed. (A slow song's first syllable can honestly last more than a second.)
SMEARED_SECONDS = 1.5
# Whisper must be compared with the voice on at least this many lines before it is preferred to the database.
WITNESS_LINES = 3


def aligner_is_the_better_witness(expected: list[float], placed_lines: list[list[Word]], phrases: list[float]) -> bool:
    """Whether, in this song, Whisper's line starts sit closer to the voice than the database's.

    Only some lines begin after a silence, where the voice coming in says
    exactly when. On those lines both witnesses can be checked. Whichever is
    closer there, taken over the song, is believed on the lines that cannot be
    checked. Databases differ: some entries are timed to a tenth of a second,
    some run half a second late throughout.
    """
    database, whisper = [], []
    for start, placed in zip(expected, placed_lines):
        if not _well_timed(placed):
            continue
        phrase = _nearest(phrases, start, SEARCH_SECONDS)
        if phrase is None:
            continue
        database.append(abs(start - (phrase - LINE_LEAD_SECONDS)))
        whisper.append(abs(placed[0].start - phrase))
    if len(whisper) < WITNESS_LINES:
        return False
    middle = lambda values: sorted(values)[len(values) // 2]
    return middle(whisper) <= middle(database)


def keep_words(words: list[Word], start: float, limit: float) -> list[Word]:
    """Begin a line at `start` and leave its other words where Whisper heard them.

    For a line whose start was found in the singing itself and that Whisper
    places in the same spot: each word is already on its own note, so sliding
    the whole line (as `fit_to_slot` does) would only move them off.
    """
    first = words[0]
    opening = Word(start, max(first.start + first.duration - start, MIN_WORD_SECONDS), first.text)
    rest = [Word(max(word.start, start + MIN_WORD_SECONDS), word.duration, word.text) for word in words[1:]]
    return fit_to_slot([opening, *rest], start, limit)


def merge_timing(
    found: Found,
    aligned: list[list[Word]] | None,
    spans: list[Span],
    duration: float,
) -> list[Line]:
    """Combine looked-up line times with Whisper's word times, line by line."""
    lines: list[Line] = []
    placed_lines = [aligned[index] if aligned and index < len(aligned) else [] for index in range(len(found.lines))]

    # Where each line begins: the database's time, corrected to the moment the
    # voice comes in wherever that moment is known (see `heard_start`).
    starts: list[float] = []
    heard: list[bool] = []
    if found.starts is not None:
        phrases = phrase_starts(spans)
        by_ear = aligner_is_the_better_witness(found.starts, placed_lines, phrases)
        for index, expected in enumerate(found.starts):
            placed = placed_lines[index]
            good = _well_timed(placed)
            better = heard_start(expected, placed[0] if good else None, phrases)
            kept = better is not None
            # A line that runs straight on from the one before has no entrance to go by.
            # Whisper's start is used for it in a song where Whisper has proved the truer.
            if better is None and by_ear and good and placed[0].duration <= SMEARED_SECONDS and abs(placed[0].start - expected) <= ALIGN_TRUST_SECONDS:
                better, kept = placed[0].start, True
            # Never at or before the line above: two lines cannot claim one entrance.
            if better is not None and starts and better <= starts[-1] + 0.2:
                better, kept = None, False
            starts.append(expected if better is None else better)
            heard.append(kept)
    # A line has until the next one begins, or until a break the database marks.
    breaks = set(found.bounds) - set(found.starts or [])
    bounds = sorted(breaks | set(starts))

    for index, text in enumerate(found.lines):
        placed = placed_lines[index]
        good = _well_timed(placed)

        if found.starts is None:
            if good:
                lines.append(Line(placed))
            continue

        start = starts[index]
        limit = next((b for b in bounds if b > start + 0.05), duration)
        if good and heard[index] and (_hears(placed[0], start + LINE_LEAD_SECONDS) or placed[0].start == start):
            words = keep_words(placed, start, limit)
        elif good and abs(placed[0].start - start) <= ALIGN_TRUST_SECONDS:
            words = fit_to_slot(placed, start, limit)
        else:
            # Spread the words over the singing, but never slower than a
            # steady pace: backing vocals after a line must not stretch it.
            units = max(len(split_units(text)), 1)
            end = min(sung_end(start, limit, spans), start + units * SPREAD_SECONDS_PER_UNIT)
            words = spread_words(text, start, end)
        if words:
            lines.append(Line(words))
    return sorted(lines, key=lambda line: line.start)


# No sung line lasts longer than this; one that does has been stretched over lyrics that are missing.
LONGEST_LINE_SECONDS = 20.0
# Lyrics with no times of their own must account for at least this share of the singing to be believed.
LEAST_COVERAGE = 0.5


def covers_the_singing(lines: list[Line], spans: list[Span]) -> bool:
    """Whether these lines account for most of the singing in the recording.

    Plain lyrics from the database carry no times, so Whisper has to find
    where each line is sung. If the entry is for another version, or is only
    part of the song, the lines land on a fraction of the singing and the rest
    goes by with nothing on screen. Then it is better to write the words down
    from the recording itself.
    """
    sung = sum(end - start for start, end in spans)
    if sung <= 0:
        return True
    proper = [line for line in lines if line.end - line.start <= LONGEST_LINE_SECONDS]
    covered = sum(max(0.0, min(end, line.end) - max(start, line.start)) for line in proper for start, end in spans)
    return covered / sung >= LEAST_COVERAGE


def sung_lines(lines: list[Line], music: Span | None) -> list[Line]:
    """Transcribed lines without the ones that are over before the music begins.

    Whisper writes down whatever it hears. In a video that opens with a scene,
    that is the dialogue; over a silent lead-in it sometimes invents a line.
    Neither is a lyric, and while they stand the opening cannot be skipped.
    """
    if not music:
        return lines
    kept = [line for line in lines if line.end > music[0]]
    return kept or lines


def build(
    vocals_wav: Path,
    title: str,
    artist: str,
    duration: float,
    spans: list[Span],
    on_progress,
    use_whisper: bool = True,
    music: Span | None = None,
    captions: dict[str, str] | None = None,
    video_language: str | None = None,
) -> dict:
    """Produce the lyrics section of a song file.

    `music` is where the backing track starts and stops, if that is known. The
    result's `span` is the part of the recording that is the song (see
    span.py), or None when that is all of it.

    `captions` are the ones uploaded with the video (WebVTT text by language)
    and `video_language` the language the video says it is in. They are turned
    to when the database has no times for the song's lines.
    """
    on_progress(0.02, "Looking up lyrics")
    found = lookup(title, artist, duration)
    lines: list[Line] = []
    source, language = "none", None
    offset: float | None = None
    kind = "lookup"

    if captions and (found is None or found.raw_starts is None):
        heard = None
        if found is None and use_whisper:
            # Nothing to compare the captions with, so hear which language is sung: a translation is not the lyrics.
            on_progress(0.08, "Checking the video's captions")
            try:
                heard = sung_language(vocals_wav, spans)
            except Exception as error:
                print(f"could not tell which language is sung: {error}")
        taken = from_captions(captions, spans, heard, video_language, found.lines if found else None)
        if taken:
            captioned, language = taken
            if found:  # the database still knows the song's proper name
                captioned.title, captioned.artist = found.title, found.artist
            found, kind = captioned, "captions"
            print(f"using the captions uploaded with the video ({language}): {len(found.lines)} lines")

    if found:
        language = guess_language(found.lines) or (_family(language) or None if kind == "captions" else None)
        aligned = None
        if use_whisper:
            on_progress(0.15, "Timing each word")
            try:
                aligned, language = align(vocals_wav, found.lines, language, spans)
            except Exception as error:  # fall back to even spacing
                print(f"word alignment unavailable: {error}")
        shift = settle_line_times(found, aligned, spans, duration, music[0] if music else None)
        if shift:
            print(f"{'the captions are' if kind == 'captions' else 'lyrics database is'} {shift:+.2f} s off this recording; all lines shifted")
        # With trusted line times the released track's place in this recording is known:
        # at the offset measured, or exactly on it when none was needed.
        # (Captions say nothing of the released track: they were timed against the video.)
        offset = (shift or 0.0) if found.starts and kind == "lookup" else None
        lines = merge_timing(found, aligned, spans, duration)
        timed = "timed" if found.starts else "plain"
        source = f"{kind}-{timed}" + ("+aligned" if aligned else "")
        if not found.starts and lines and use_whisper and not covers_the_singing(lines, spans):
            print("the lyrics found cover less than half of the singing; writing them down from the recording instead")
            lines, offset = [], None

    if not lines and use_whisper:
        on_progress(0.3, "No lyrics found, transcribing")
        try:
            lines, language = transcribe(vocals_wav, spans)
            lines = sung_lines(lines, music)
            source = "transcribed"
        except Exception as error:
            print(f"transcription failed: {error}")

    result_lines = [line.to_json() for line in lines]
    has_furigana = False
    try:
        from . import furigana

        has_furigana = furigana.add_to_lyrics({"lines": result_lines})
    except Exception as error:  # lyrics without furigana are still lyrics
        print(f"furigana unavailable: {error}")

    from . import span as song

    whole = song.song_span(
        duration,
        first_line=lines[0].start if lines else None,
        last_line=lines[-1].end if lines else None,
        offset=offset,
        released_length=found.duration if found and offset is not None else None,
        music=music,
    )
    on_progress(1.0, None)
    return {
        "source": source,
        "language": language,
        "furigana": has_furigana,
        "span": list(whole) if whole else None,
        "lines": result_lines,
        "matchedTitle": found.title if found else None,
        "matchedArtist": found.artist if found else None,
    }
