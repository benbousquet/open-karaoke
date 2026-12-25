"""Furigana: the small kana printed above kanji to show how they are read.

A tokenizer (MeCab with the UniDic dictionary, via fugashi) splits a line into
words and gives each a reading. This module then works out which part of the
reading belongs to the kanji, so that 数える gets かぞ over 数 and nothing over
える.

Readings are a dictionary's best guess. Song lyrics love unusual readings
(writing 運命 and singing "sadame"), and no dictionary can know those.
"""

from __future__ import annotations

import re

_KANJI = "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆ヵヶ"
_KANJI_RUN = re.compile(f"[{_KANJI}]+")
_HAS_KANA = re.compile("[\u3040-\u30ff]")
_PIECES = re.compile(f"[{_KANJI}]+|[^{_KANJI}]+")

Span = tuple[int, int, str]  # start, end (character positions), reading


def to_hiragana(text: str) -> str:
    """Katakana to hiragana; everything else unchanged."""
    return "".join(chr(ord(c) - 0x60) if "\u30a1" <= c <= "\u30f6" else c for c in text)


def split_reading(surface: str, reading: str) -> list[Span]:
    """Share a word's reading out among its kanji.

    `surface` is the word as written (食べる), `reading` how it is said (たべる).
    Returns one span per run of kanji, positions relative to the word:
    [(0, 1, "た")]. Kana already in the word anchor the split.
    """
    reading = to_hiragana(reading)
    if not _KANJI_RUN.search(surface) or to_hiragana(surface) == reading:
        return []

    # Turn 食べる into the pattern (.+?)べる and match it against たべる.
    pattern, runs = "", []
    for piece in _PIECES.finditer(surface):
        if _KANJI_RUN.fullmatch(piece.group()):
            pattern += "(.+?)"
            runs.append((piece.start(), piece.end()))
        else:
            pattern += re.escape(to_hiragana(piece.group()))
    match = re.fullmatch(pattern, reading)
    if match:
        return [(start, end, text) for (start, end), text in zip(runs, match.groups())]

    # The kana didn't line up (an irregular reading). Put the whole reading
    # over the whole word, minus any ending the two visibly share.
    plain = to_hiragana(surface)
    shared = 0
    while shared < min(len(plain), len(reading)) - 1 and plain[-1 - shared] == reading[-1 - shared]:
        if _KANJI_RUN.fullmatch(surface[-1 - shared]):
            break
        shared += 1
    return [(0, len(surface) - shared, reading[: len(reading) - shared])]


_tagger = None


def _tokens(text: str):
    """Yield (surface, reading or None) for each word of `text`."""
    global _tagger
    if _tagger is None:
        import fugashi

        _tagger = fugashi.Tagger()
    for word in _tagger(text):
        yield word.surface, getattr(word.feature, "kana", None)


def annotate(text: str, tokens=None) -> list[dict]:
    """Furigana for one line: [{"s": start, "e": end, "r": reading}, ...]."""
    spans: list[dict] = []
    cursor = 0
    for surface, reading in tokens if tokens is not None else _tokens(text):
        at = text.find(surface, cursor)
        if at < 0:
            continue
        cursor = at + len(surface)
        if not reading or reading == "*":
            continue
        for start, end, kana in split_reading(surface, reading):
            if kana:
                spans.append({"s": at + start, "e": at + end, "r": kana})
    return spans


def is_japanese(lines: list[dict]) -> bool:
    return any(_HAS_KANA.search(word["text"]) for line in lines for word in line["words"])


def add_to_lyrics(lyrics: dict) -> bool:
    """Add a `ruby` list to every line that has kanji. Returns True if any was added.

    Positions count characters in the line's words joined together, which is
    how the app lays the line out.
    """
    lines = lyrics.get("lines", [])
    if not is_japanese(lines):
        return False
    added = False
    for line in lines:
        text = "".join(word["text"] for word in line["words"])
        spans = annotate(text) if _KANJI_RUN.search(text) else []
        if spans:
            line["ruby"] = spans
            added = True
        else:
            line.pop("ruby", None)
    return added
