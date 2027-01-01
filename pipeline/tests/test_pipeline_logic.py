"""Tests for the parts of the pipeline that are plain logic (no models, no network)."""

import json
import zipfile
from types import SimpleNamespace

import numpy as np

from utabako_pipeline import bundle, furigana, lyrics, melody, span
from utabako_pipeline.download import caption_languages, clean_title, guess_song, shift_filter, shifted_name, video_url


# ---------------------------------------------------------------- song naming

def test_label_metadata_wins():
    guess = guess_song({"track": "Paper Lanterns", "artist": "The Tide Pools, Guest", "title": "whatever"})
    assert (guess.title, guess.artist) == ("Paper Lanterns", "The Tide Pools")


def test_dash_title_is_split_and_noise_removed():
    guess = guess_song({"title": "The Tide Pools - Paper Lanterns (Official Music Video) [4K]", "channel": "TidePoolsVEVO"})
    assert (guess.title, guess.artist) == ("Paper Lanterns", "The Tide Pools")


def test_japanese_quoted_title():
    guess = guess_song({"title": "潮だまり「紙の灯籠」Music Video", "channel": "潮だまり"})
    assert (guess.title, guess.artist) == ("紙の灯籠", "潮だまり")


def test_falls_back_to_channel():
    guess = guess_song({"title": "Paper Lanterns (Lyric Video)", "channel": "The Tide Pools - Topic"})
    assert (guess.title, guess.artist) == ("Paper Lanterns", "The Tide Pools")


def test_channel_suffix_is_dropped():
    assert clean_title("Paper Lanterns – The Tide Pools | Harbour Radio") == "Paper Lanterns – The Tide Pools"


def test_clean_title_keeps_meaningful_brackets():
    assert clean_title("Paper Lanterns (Acoustic)") == "Paper Lanterns (Acoustic)"


# ---------------------------------------------------------------- melody

def _curve(segments, hop=melody.HOP_SECONDS):
    """Build a pitch curve from (seconds, midi-or-None) segments."""
    midi = []
    for seconds, pitch in segments:
        midi += [np.nan if pitch is None else pitch] * int(round(seconds / hop))
    midi = np.array(midi, dtype=float)
    return np.arange(len(midi)) * hop, midi


def test_steady_pitches_become_notes():
    times, midi = _curve([(0.5, None), (0.6, 60.1), (0.3, None), (0.5, 64.0)])
    notes = melody.notes_from_pitch(times, midi)
    assert [n.pitch for n in notes] == [60, 64]
    assert abs(notes[0].start - 0.5) < 0.05 and abs(notes[0].duration - 0.6) < 0.06


def test_pitch_jump_without_silence_splits_note():
    times, midi = _curve([(0.5, 60.0), (0.5, 62.0)])
    assert [n.pitch for n in melody.notes_from_pitch(times, midi)] == [60, 62]


def test_vibrato_stays_one_note():
    times, _ = _curve([(1.0, 60.0)])
    wobble = 60 + 0.3 * np.sin(times * 2 * np.pi * 6)
    notes = melody.notes_from_pitch(times, wobble)
    assert len(notes) == 1 and notes[0].pitch == 60


def test_blips_are_dropped_and_short_gaps_bridged():
    times, midi = _curve([(0.4, 60.0), (0.05, None), (0.4, 60.0), (0.5, None), (0.05, 70.0)])
    notes = melody.notes_from_pitch(times, midi)
    assert len(notes) == 1 and notes[0].duration > 0.8


def test_octave_outliers_are_pulled_back_but_real_leaps_kept():
    notes = [melody.Note(i * 0.5, 0.4, p) for i, p in enumerate([60, 62, 48, 64, 67, 62, 76, 60])]
    tamed = [n.pitch for n in melody.tame_octaves(notes)]
    assert tamed == [60, 62, 60, 64, 67, 62, 64, 60]


def test_voiced_spans():
    times, midi = _curve([(1.0, None), (1.0, 60.0), (1.0, None), (1.0, 62.0)])
    spans = melody.voiced_spans(times, midi)
    assert len(spans) == 2 and abs(spans[0][0] - 1.0) < 0.05 and abs(spans[1][1] - 4.0) < 0.05


# ---------------------------------------------------------------- lyrics

def test_parse_lrc_handles_metadata_repeats_and_blank_lines():
    text = "[ar:Someone]\n[00:12.50]first line\n[00:20.00][01:05.25]chorus line\n[00:30.00]\n"
    assert lyrics.parse_lrc(text) == [
        (12.5, "first line"),
        (20.0, "chorus line"),
        (30.0, ""),
        (65.25, "chorus line"),
    ]


def test_split_units_words_and_characters():
    assert lyrics.split_units("Hello there, world") == ["Hello ", "there, ", "world"]
    assert lyrics.split_units("紙の灯籠、ゆれる") == ["紙", "の", "灯", "籠、", "ゆ", "れ", "る"]
    assert lyrics.split_units("夜の city lights") == ["夜", "の ", "city ", "lights"]


def test_guess_language():
    assert lyrics.guess_language(["紙の灯籠"]) == "ja"
    assert lyrics.guess_language(["종이 등불"]) == "ko"
    assert lyrics.guess_language(["paper lanterns"]) is None


def test_spread_words_fills_the_window():
    words = lyrics.spread_words("one three", 10.0, 12.0)
    assert [w.text for w in words] == ["one ", "three"]
    assert words[0].start == 10.0 and abs(words[-1].start + words[-1].duration - 12.0) < 1e-6
    assert words[1].duration > words[0].duration


def test_sung_end_stops_where_the_singing_stops():
    assert lyrics.sung_end(10.0, 20.0, [(9.0, 13.5), (25.0, 30.0)]) == 13.5
    assert lyrics.sung_end(10.0, 20.0, []) == 20.0


def test_choose_record_prefers_timed_lyrics_of_matching_length():
    records = [
        {"id": 1, "duration": 200, "plainLyrics": "a"},
        {"id": 2, "duration": 241, "syncedLyrics": "[00:01.00]a"},
        {"id": 3, "duration": 200, "syncedLyrics": "[00:01.00]a"},
        {"id": 4, "duration": 200, "instrumental": True},
    ]
    assert lyrics.choose_record(records, 201.0)["id"] == 3


def _w(text, start, end):
    return SimpleNamespace(word=text, start=start, end=end)


def test_assign_words_to_lines_by_character_count():
    timed = [_w(" paper", 1, 1.5), _w(" lanterns", 1.5, 2), _w(" drift", 3, 3.5), _w("ing", 3.5, 4)]
    groups = lyrics.assign_words_to_lines(["paper lanterns", "drifting"], timed)
    assert [[w.word for w in g] for g in groups] == [[" paper", " lanterns"], [" drift", "ing"]]


def test_aligned_lines_are_pinned_to_their_known_start():
    found = lyrics.Found(lines=["paper lanterns", "drifting slowly"], starts=[10.0, 20.0], bounds=[10.0, 20.0, 30.0])
    aligned = [
        [lyrics.Word(10.6, 0.5, "paper "), lyrics.Word(11.3, 0.8, "lanterns")],  # 0.6 s late: slid back
        [lyrics.Word(44.0, 0.5, "drifting "), lyrics.Word(44.6, 0.5, "slowly")],  # way off: not trusted
    ]
    lines = lyrics.merge_timing(found, aligned, spans=[(20.0, 24.0)], duration=60.0)
    assert lines[0].start == 10.0
    assert abs(lines[0].words[1].start - 10.7) < 1e-6  # the gap between the words is kept
    assert lines[1].start == 20.0 and lines[1].end <= 20.0 + 2 * lyrics.SPREAD_SECONDS_PER_UNIT + 1e-6


def test_a_line_is_squeezed_into_its_slot_and_no_word_is_instant():
    words = [lyrics.Word(5.0, 0.0, "a "), lyrics.Word(5.5, 0.4, "b "), lyrics.Word(15.0, 3.0, "c")]
    fitted = lyrics.fit_to_slot(words, start=5.0, limit=9.0)
    assert fitted[0].start == 5.0 and fitted[-1].start + fitted[-1].duration <= 9.0
    assert all(word.duration >= lyrics.MIN_WORD_SECONDS for word in fitted)
    assert [word.start for word in fitted] == sorted(word.start for word in fitted)


def test_backing_vocals_after_a_line_do_not_stretch_it():
    found = lyrics.Found(lines=["one two three"], starts=[10.0], bounds=[10.0, 40.0])
    lines = lyrics.merge_timing(found, None, spans=[(10.0, 39.0)], duration=60.0)
    assert lines[0].end - lines[0].start <= 3 * lyrics.SPREAD_SECONDS_PER_UNIT + 1e-6


def _found(raw, same_length=True):
    return lyrics.Found(lines=["a b"] * len(raw), raw_starts=list(raw), raw_bounds=list(raw), same_length=same_length,
                        starts=list(raw) if same_length else None, bounds=list(raw) if same_length else [])


def _aligned(starts):
    return [[lyrics.Word(t, 0.4, "a "), lyrics.Word(t + 0.5, 0.4, "b")] for t in starts]


def test_a_video_that_starts_later_shifts_every_line():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0, 30.0]
    found = _found(raw)
    # Whisper hears every line about 1.25 s after the database time (one line is an outlier).
    shift = lyrics.settle_line_times(found, _aligned([11.3, 15.2, 19.25, 23.3, 31.0, 31.2]))
    assert abs(shift - 1.1) < 0.1
    assert all(abs(new - old - shift) < 1e-9 for new, old in zip(found.starts, raw))


def test_a_matching_recording_is_left_exactly_on_the_database_times():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0]
    found = _found(raw)
    assert lyrics.settle_line_times(found, _aligned([t + 0.2 for t in raw])) == 0.0
    assert found.starts == raw


def test_an_offset_rescues_a_recording_of_a_different_length():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0]
    found = _found(raw, same_length=False)  # e.g. a video with an 8 s intro
    shift = lyrics.settle_line_times(found, _aligned([t + 8.15 for t in raw]))
    assert abs(shift - 8.0) < 1e-6 and found.starts == [t + 8.0 for t in raw]


def test_scattered_offsets_are_not_believed():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0, 30.0]
    different_length = _found(raw, same_length=False)
    assert lyrics.settle_line_times(different_length, _aligned([12.0, 9.0, 25.0, 20.0, 31.0, 38.0])) is None
    assert different_length.starts is None  # a different arrangement: rely on alignment alone
    same = _found(raw)
    lyrics.settle_line_times(same, None)
    assert same.starts == raw


def test_a_phrase_begins_where_a_voice_comes_in_after_a_silence():
    spans = [(1.0, 1.1), (5.0, 7.0), (7.2, 8.0), (10.0, 12.0)]
    # 1.0 is a click, and 7.2 follows too soon to be a new phrase.
    assert lyrics.phrase_starts(spans) == [5.0, 10.0]
    assert lyrics.phrase_starts([]) == []


def test_the_voice_is_believed_only_when_something_agrees_with_it():
    phrases = [20.6]
    lead = lyrics.LINE_LEAD_SECONDS
    # Whisper hears the line where the voice comes in: the database was half a second early.
    assert abs(lyrics.heard_start(20.0, lyrics.Word(20.5, 0.4, "paper "), phrases) - (20.6 - lead)) < 1e-9
    # Whisper stretched the first word back over the silence; the voice still comes in inside it.
    assert abs(lyrics.heard_start(20.0, lyrics.Word(18.9, 2.1, "paper "), phrases) - (20.6 - lead)) < 1e-9
    # Whisper is elsewhere and the database is not close: that entrance may be a backing singer.
    assert lyrics.heard_start(20.0, lyrics.Word(19.9, 0.4, "paper "), phrases) is None
    # No Whisper, but the database is close: the voice settles it.
    assert abs(lyrics.heard_start(20.3, None, phrases) - (20.6 - lead)) < 1e-9
    # Nobody comes in anywhere near.
    assert lyrics.heard_start(40.0, lyrics.Word(40.0, 0.4, "paper "), phrases) is None
    # A tenth of a second is no disagreement: the database time stands.
    assert lyrics.heard_start(20.55, None, phrases) is None


def test_the_offset_is_measured_to_where_the_voice_comes_in():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0, 30.0]
    found = _found(raw)
    # Whisper hears each line 2.5 s after the database; the voice actually comes in 2.6 s after.
    spans = [(t + 2.6, t + 4.4) for t in raw]
    shift = lyrics.settle_line_times(found, _aligned([t + 2.5 for t in raw]), spans)
    assert abs(shift - (2.6 - lyrics.LINE_LEAD_SECONDS)) < 1e-9
    assert all(abs(new - old - shift) < 1e-9 for new, old in zip(found.starts, raw))


def test_a_line_the_database_marks_early_starts_with_the_voice_and_keeps_its_words():
    found = lyrics.Found(lines=["paper lanterns drift", "over the harbour"], starts=[10.0, 20.0], bounds=[10.0, 20.0, 30.0])
    aligned = [
        [lyrics.Word(10.55, 0.4, "paper "), lyrics.Word(11.3, 0.8, "lanterns "), lyrics.Word(12.6, 0.5, "drift")],
        [lyrics.Word(20.05, 0.4, "over "), lyrics.Word(20.5, 0.3, "the "), lyrics.Word(20.9, 0.6, "harbour")],
    ]
    # The voice comes in at 10.6 for the first line (the database is 0.6 s early) and at 20.0 for the second.
    lines = lyrics.merge_timing(found, aligned, spans=[(10.6, 13.2), (20.0, 21.6)], duration=60.0)
    assert abs(lines[0].start - (10.6 - lyrics.LINE_LEAD_SECONDS)) < 1e-9
    # Each later word stays on its own note rather than being slid along with the first.
    assert [round(word.start, 2) for word in lines[0].words[1:]] == [11.3, 12.6]
    assert abs(lines[0].words[0].start + lines[0].words[0].duration - 10.95) < 1e-9
    # Where database and voice already agree, nothing moves.
    assert lines[1].start == 20.0


def _legato(database_late: float, whisper_off: float):
    """Ten lines four seconds apart. The voice only pauses before lines 0, 3, 6 and 9; the rest run on."""
    sung = [10.0 + 4.0 * i for i in range(10)]
    found = lyrics.Found(lines=["paper lanterns"] * 10, starts=[t + database_late for t in sung], bounds=[t + database_late for t in sung] + [60.0])
    aligned = [[lyrics.Word(t + whisper_off, 0.4, "paper "), lyrics.Word(t + whisper_off + 0.6, 0.8, "lanterns")] for t in sung]
    spans = [(sung[i], sung[i + 3] - 0.8) if i + 3 < len(sung) else (sung[i], sung[i] + 3.0) for i in (0, 3, 6, 9)]
    return sung, found, aligned, spans


def test_lines_that_run_on_follow_whisper_where_whisper_is_the_truer():
    # The database runs half a second late throughout; Whisper is on the voice.
    sung, found, aligned, spans = _legato(database_late=0.5, whisper_off=0.02)
    lines = lyrics.merge_timing(found, aligned, spans, duration=80.0)
    assert all(abs(line.start - at) <= 0.1 for line, at in zip(lines, sung))
    # ...and each line's second word stays where Whisper heard it.
    assert abs(lines[1].words[1].start - (sung[1] + 0.62)) < 1e-6


def test_lines_that_run_on_keep_the_database_where_it_is_the_truer():
    # The database is on the voice; Whisper wanders 0.6 s late.
    sung, found, aligned, spans = _legato(database_late=0.0, whisper_off=0.6)
    lines = lyrics.merge_timing(found, aligned, spans, duration=80.0)
    assert [round(line.start, 2) for line in lines] == [round(t, 2) for t in found.starts]


def test_a_first_word_stretched_back_is_not_believed():
    sung, found, aligned, spans = _legato(database_late=0.5, whisper_off=0.02)
    aligned[4][0] = lyrics.Word(sung[4] - 1.1, 2.0, "paper ")  # smeared back over the line before
    lines = lyrics.merge_timing(found, aligned, spans, duration=80.0)
    assert lines[4].start == found.starts[4]


def test_two_lines_never_claim_the_same_entrance():
    found = lyrics.Found(lines=["paper lanterns", "drifting slowly"], starts=[10.0, 10.5], bounds=[10.0, 10.5, 30.0])
    lines = lyrics.merge_timing(found, None, spans=[(10.3, 14.0)], duration=60.0)
    assert lines[0].start < lines[1].start
    assert lines[1].start == 10.5


def _repetitive(raw, sung_at, length=3.0):
    """A song whose lines all last the same: the voice comes in at each of `sung_at`."""
    return [(t, t + length) for t in sung_at]


def test_an_offset_the_lengths_cannot_explain_is_checked_against_the_voice():
    # Every line seven seconds after the last, as in a slow verse. The video starts 1.7 s before the
    # database's recording and is the same length, but Whisper has put every line one line early.
    raw = [13.0 + 7.0 * i for i in range(12)]
    found = _found(raw)
    found.duration = 240.0
    sung = [t - 1.7 for t in raw]
    one_line_early = _aligned([t - 7.0 for t in sung])
    shift = lyrics.settle_line_times(found, one_line_early, _repetitive(raw, sung), duration=240.0, music_start=0.5)
    assert abs(shift - (-1.7 - lyrics.LINE_LEAD_SECONDS)) < 0.11
    assert abs(found.starts[0] - (sung[0] - lyrics.LINE_LEAD_SECONDS)) < 0.11


def test_a_real_opening_is_believed_even_when_the_lengths_do_not_show_it():
    # The database entry was timed against the album track but filed under the video's length.
    # The video opens with 55 s that are not the song: no music, though people are talking.
    raw = [1.0 + 5.0 * i for i in range(20)]
    found = _found(raw)
    found.duration = 290.0
    sung = [t + 55.0 for t in raw]
    talking = [(5.0, 9.0), (12.0, 20.0), (30.0, 41.0)]
    spans = talking + _repetitive(raw, sung)
    shift = lyrics.settle_line_times(found, _aligned([t + 0.05 for t in sung]), spans, duration=290.5, music_start=55.5)
    assert abs(shift - 55.0) < 0.15


def test_an_offset_within_what_the_lengths_allow_is_left_alone():
    raw = [10.0, 14.0, 18.0, 22.0, 26.0, 30.0]
    found = _found(raw)
    found.duration = 200.0
    # A video 8 s longer than the release, all of it at the front.
    shift = lyrics.settle_line_times(found, _aligned([t + 8.15 for t in raw]), [], duration=208.0)
    assert abs(shift - 8.0) < 1e-6


def test_lyrics_stranded_over_an_opening_are_moved_onto_the_voice():
    # The video opens with 27 s the database's recording lacks, and Whisper placed nothing usable.
    raw = [14.0 + 5.0 * i for i in range(20)]
    found = _found(raw)
    found.duration = 271.0
    sung = [t + 27.0 for t in raw]
    shift = lyrics.settle_line_times(found, [[] for _ in raw], _repetitive(raw, sung), duration=268.8, music_start=27.0)
    assert abs(shift - (27.0 - lyrics.LINE_LEAD_SECONDS)) < 0.11


def test_a_few_lines_over_silence_are_no_reason_to_move_a_song():
    raw = [10.0 + 5.0 * i for i in range(20)]
    found = _found(raw)
    found.duration = 200.0
    spans = [(t, t + 3.0) for t in raw[2:]]  # the first two lines are spoken: no pitch to hear
    assert lyrics.settle_line_times(found, [[] for _ in raw], spans, duration=200.0) is None
    assert found.starts == raw


def test_lyrics_that_miss_most_of_the_singing_are_not_believed():
    spans = [(10.0 + 6.0 * i, 14.0 + 6.0 * i) for i in range(30)]  # two minutes of singing in three
    line = lambda start, end: lyrics.Line([lyrics.Word(start, end - start, "paper")])
    whole = [line(start, end) for start, end in spans]
    assert lyrics.covers_the_singing(whole, spans)
    assert not lyrics.covers_the_singing(whole[:8], spans)
    # One line stretched over a minute and a half is missing lyrics, not a long line.
    assert not lyrics.covers_the_singing(whole[:8] + [line(60.0, 190.0)], spans)
    assert lyrics.covers_the_singing([], [])


def test_a_different_edit_gets_an_offset_for_each_section():
    # The video's interlude after line 10 is 7 s shorter than the album's.
    raw = [13.0 + 7.0 * i for i in range(10)] + [105.0 + 7.0 * i for i in range(10)]
    found = _found(raw)
    found.duration = 295.0
    sung = [t - 1.8 for t in raw[:10]] + [t - 8.8 for t in raw[10:]]
    aligned = _aligned(sung)
    aligned[4] = _aligned([sung[4] + 3.0])[0]  # one line Whisper got wrong
    assert [(first, round(offset, 1)) for first, offset in lyrics.sections(found, aligned)] == [(0, -1.8), (10, -8.8)]
    lyrics.settle_line_times(found, aligned, _repetitive(raw, sung), duration=294.0, music_start=0.5)
    assert all(abs(start - at) < 0.05 for start, at in zip(found.starts, sung))


def test_the_same_edit_is_one_section():
    raw = [10.0 + 4.0 * i for i in range(12)]
    wobbly = _aligned([t + 0.6 + (0.3 if i % 3 == 0 else -0.2) for i, t in enumerate(raw)])
    assert len(lyrics.sections(_found(raw), wobbly)) == 1
    assert lyrics.sections(_found(raw), [[] for _ in raw]) == []


def test_words_heard_before_the_music_are_not_lyrics():
    line = lambda start, end: lyrics.Line([lyrics.Word(start, end - start, "paper")])
    spoken, sung = [line(0.0, 22.0), line(24.0, 30.0)], [line(39.7, 42.0), line(42.4, 50.0)]
    assert lyrics.sung_lines(spoken + sung, (37.0, 392.0)) == sung
    assert lyrics.sung_lines(spoken + sung, None) == spoken + sung
    # A line that is still going when the music comes in is kept, and so is everything if nothing else would be.
    assert lyrics.sung_lines([line(35.0, 38.0)] + sung, (37.0, 392.0))[0].start == 35.0
    assert lyrics.sung_lines(spoken, (37.0, 392.0)) == spoken


def test_a_recording_at_another_speed_keeps_none_of_the_database_times():
    # The database's version is 4% faster: its lines slip further behind ours all the way through.
    raw = [17.0 + 4.5 * i for i in range(24)]
    found = _found(raw, same_length=False)
    ours = _aligned([4.5 + t * 1.04 - 0.7 for t in raw])
    assert lyrics.drifts(found, ours)
    assert lyrics.settle_line_times(found, ours, [], duration=321.0) is None
    assert found.starts is None
    # A steady offset is not a drift.
    assert not lyrics.drifts(_found(raw, same_length=False), _aligned([t + 8.0 for t in raw]))


def test_where_the_music_starts_and_stops():
    quiet, playing = [0.004] * 20, [0.2] * 400  # ten quiet seconds, then 200 of music
    assert span.music_span(quiet + playing + quiet) == (10.0, 210.0)
    # A bang in the opening is not the music starting.
    assert span.music_span([0.004] * 6 + [0.3] * 2 + [0.004] * 12 + playing) == (10.0, 210.0)
    assert span.music_span([0.2] * 400) == (0.0, 200.0)
    assert span.music_span([0.0] * 400) is None
    assert span.music_span([0.2] * 10) is None  # too short to say


def test_an_opening_before_the_released_track_is_left_out():
    # The released track begins 55 s into a 291 s video, and its first line is a second later.
    assert span.song_span(291.0, first_line=56.3, last_line=282.0, offset=55.2, released_length=291.0) == (53.3, 291.0)
    # Credits after the released track are left out too.
    assert span.song_span(300.0, first_line=20.0, last_line=230.0, offset=8.0, released_length=240.0) == (8.0, 248.0)


def test_a_few_seconds_either_end_are_not_worth_skipping():
    assert span.song_span(272.0, first_line=35.8, last_line=263.0, offset=2.6, released_length=270.0) is None
    assert span.song_span(240.0, first_line=10.0, last_line=230.0) is None


def test_without_database_timing_the_music_says_where_the_song_begins():
    assert span.song_span(411.0, first_line=42.4, last_line=330.0, music=(37.0, 392.0)) == (37.0, 411.0)
    # ...but a quiet intro that is sung over is part of the song: never later than a run-up to the first line.
    assert span.song_span(268.0, first_line=14.4, last_line=218.0, music=(27.0, 259.0)) == (11.4, 268.0)
    assert span.song_span(250.0, first_line=1.0, last_line=230.0, music=(20.0, 240.0)) is None


def test_a_quiet_intro_of_the_released_track_is_part_of_the_song():
    # The database's recording is ours, second for second: its soft opening stays, however quiet.
    assert span.song_span(268.8, first_line=14.4, last_line=218.0, offset=0.0, released_length=271.0, music=(27.0, 259.5)) is None


def test_the_span_is_kept_in_the_manifest_only_when_there_is_one():
    manifest = {"id": "abc"}
    bundle.set_span(manifest, [53.3, 291.0])
    assert manifest["span"] == {"start": 53.3, "end": 291.0}
    bundle.set_span(manifest, None)
    assert "span" not in manifest


def test_merge_without_line_times_keeps_only_aligned_lines():
    found = lyrics.Found(lines=["paper lanterns", "drifting slowly"])
    aligned = [[lyrics.Word(5.0, 0.5, "paper "), lyrics.Word(5.6, 0.5, "lanterns")], []]
    lines = lyrics.merge_timing(found, aligned, spans=[], duration=60.0)
    assert len(lines) == 1 and lines[0].start == 5.0


# ---------------------------------------------------------------- song file

def test_song_file_round_trip(tmp_path):
    backing = tmp_path / "instrumental.m4a"
    backing.write_bytes(b"fake audio")
    path, manifest = bundle.write_song(
        tmp_path / "library",
        song_id="abc123",
        title="Paper: Lanterns?",
        artist="The Tide Pools",
        duration=201.5,
        source={"kind": "file", "name": "x.mp3"},
        melody={"notes": [{"t": 1, "d": 0.5, "p": 60}], "low": 60, "high": 60},
        lyrics={"source": "none", "language": None, "lines": []},
        files={"instrumental": backing, "video": None, "cover": tmp_path / "missing.jpg"},
    )
    assert path.name == "The Tide Pools - Paper Lanterns [abc123].uta"
    with zipfile.ZipFile(path) as archive:
        assert archive.namelist()[0] == "manifest.json"
        stored = json.loads(archive.read("manifest.json"))
        assert archive.read("instrumental.m4a") == b"fake audio"
    assert stored == manifest
    assert stored["files"] == {"instrumental": "instrumental.m4a"} and stored["noteCount"] == 1


# ---------------------------------------------------------------- furigana

def test_reading_goes_over_the_kanji_only():
    assert furigana.split_reading("数える", "カゾエル") == [(0, 1, "かぞ")]
    assert furigana.split_reading("小さな", "チイサナ") == [(0, 1, "ちい")]
    assert furigana.split_reading("今日", "キョウ") == [(0, 2, "きょう")]


def test_kana_between_kanji_anchors_the_split():
    assert furigana.split_reading("思い出", "オモイデ") == [(0, 1, "おも"), (2, 3, "で")]
    assert furigana.split_reading("お祭り", "オマツリ") == [(1, 2, "まつ")]


def test_no_furigana_for_kana_or_latin():
    assert furigana.split_reading("あかり", "アカリ") == []
    assert furigana.split_reading("ランタン", "ランタン") == []
    assert furigana.split_reading("harbour", "") == []


def test_irregular_reading_falls_back_to_the_whole_word():
    # The kana in the word does not appear in this reading, so nothing anchors it.
    assert furigana.split_reading("灯り", "トモシビ") == [(0, 2, "ともしび")]


def test_annotate_places_spans_in_the_line():
    tokens = [("港", "ミナト"), ("の", "ノ"), ("灯り", "アカリ"), ("を", "ヲ"), ("数える", "カゾエル"), ("night", None)]
    assert furigana.annotate("港の灯りを数える night", tokens) == [
        {"s": 0, "e": 1, "r": "みなと"},
        {"s": 2, "e": 3, "r": "あか"},
        {"s": 5, "e": 6, "r": "かぞ"},
    ]


def test_real_tokenizer_end_to_end():
    lyrics_data = {"lines": [
        {"words": [{"text": "静かな"}, {"text": "港で"}]},
        {"words": [{"text": "hello "}, {"text": "world"}]},
    ]}
    assert furigana.add_to_lyrics(lyrics_data) is True
    assert lyrics_data["lines"][0]["ruby"] == [{"s": 0, "e": 1, "r": "しず"}, {"s": 3, "e": 4, "r": "みなと"}]
    assert "ruby" not in lyrics_data["lines"][1]


def test_english_songs_are_left_alone():
    assert furigana.add_to_lyrics({"lines": [{"words": [{"text": "paper "}, {"text": "lanterns"}]}]}) is False


def test_replace_lyrics_keeps_the_media(tmp_path):
    backing = tmp_path / "instrumental.m4a"
    backing.write_bytes(b"fake audio")
    path, manifest = bundle.write_song(
        tmp_path / "library", song_id="abc", title="T", artist="A", duration=1.0, source={"kind": "file", "name": "x"},
        melody={"notes": []}, lyrics={"source": "none", "language": "ja", "lines": []}, files={"instrumental": backing},
    )
    manifest["hasFurigana"] = True
    bundle.replace_lyrics(path, manifest, {"lines": [{"words": [], "ruby": []}], "furigana": True})
    stored_manifest, stored_lyrics = bundle.read_song(path)
    assert stored_manifest["hasFurigana"] is True and stored_lyrics["furigana"] is True
    with zipfile.ZipFile(path) as archive:
        assert archive.namelist()[0] == "manifest.json"
        assert archive.read("instrumental.m4a") == b"fake audio"
        assert archive.read("melody.json")


# ---------------------------------------------------------------- key change

def test_key_change_moves_pitch_and_restores_speed():
    up_an_octave = shift_filter(12)
    assert up_an_octave == "asetrate=88200.000,aresample=44100,atempo=0.500000"
    down_two = shift_filter(-2)
    rate = float(down_two.split(",")[0].split("=")[1])
    tempo = float(down_two.split("atempo=")[1])
    assert abs(rate / 44100 * tempo - 1) < 1e-5  # the two factors cancel: same length as before


def test_shifted_files_are_named_by_key():
    assert shifted_name("instrumental", 2) == "instrumental.key+2.m4a"
    assert shifted_name("vocals", -3) == "vocals.key-3.m4a"


def test_an_edit_made_by_hand_is_saved_and_the_original_kept(tmp_path):
    backing = tmp_path / "instrumental.m4a"
    backing.write_bytes(b"fake audio")
    path, _ = bundle.write_song(
        tmp_path / "library", song_id="abc123", title="Paper Lanterns", artist="The Tide Pools", duration=200.0, source={"kind": "file", "name": "x"},
        melody={"notes": [{"t": 1.0, "d": 0.5, "p": 60}, {"t": 2.0, "d": 0.5, "p": 30}], "low": 30, "high": 60},
        lyrics={"source": "transcribed", "language": "en", "lines": [{"start": 1.0, "end": 2.0, "words": [{"t": 1.0, "d": 1.0, "text": "paper"}]}]},
        files={"instrumental": backing},
    )
    changes = {
        "lines": [{"start": 1.4, "end": 2.4, "words": [{"t": 1.4, "d": 1.0, "text": "paper"}]}],
        "notes": [{"t": 1.0, "d": 0.5, "p": 60}],
        "span": {"start": 0.5, "end": 190.0},
    }
    manifest = bundle.apply_edit(path, changes)
    assert manifest["edited"] is True and manifest["noteCount"] == 1 and manifest["span"] == {"start": 0.5, "end": 190.0}
    with zipfile.ZipFile(path) as archive:
        assert archive.namelist()[0] == "manifest.json"
        assert json.loads(archive.read("lyrics.json"))["lines"][0]["start"] == 1.4
        assert json.loads(archive.read("lyrics.json"))["source"] == "transcribed"
        assert json.loads(archive.read("melody.json")) == {"notes": changes["notes"], "low": 60, "high": 60}
        assert archive.read("instrumental.m4a") == b"fake audio"
    # The original is kept the first time, and not overwritten by a second edit.
    backup = path.with_suffix(".before-edit")
    with zipfile.ZipFile(backup) as archive:
        assert len(json.loads(archive.read("melody.json"))["notes"]) == 2
    bundle.apply_edit(path, {**changes, "notes": [], "span": None})
    with zipfile.ZipFile(backup) as archive:
        assert len(json.loads(archive.read("melody.json"))["notes"]) == 2
    with zipfile.ZipFile(path) as archive:
        assert "span" not in json.loads(archive.read("manifest.json"))


# ---------------------------------------------------------------- captions uploaded with the video


def _vtt(cues):
    def stamp(seconds):
        return f"{int(seconds // 3600):02d}:{int(seconds % 3600 // 60):02d}:{seconds % 60:06.3f}"

    return "WEBVTT\nKind: captions\nLanguage: en\n\n" + "\n\n".join(f"{stamp(a)} --> {stamp(b)}\n{text}" for a, b, text in cues) + "\n"


# Eight made-up lines, four seconds apart, each sung for three seconds.
_SONG = [(10 + 4 * i, 13 + 4 * i, f"made up line number {word}") for i, word in enumerate("one two three four five six seven eight".split())]
_SINGING = [(start + 0.2, end) for start, end, _ in _SONG]


def test_vtt_cues_are_read_with_their_times_and_cleaned():
    text = _vtt([(1, 3, "[Music]"), (61.5, 64, "\u266a <c.yellow>first</c> &amp; second \u266a\nthird line"), (3700, 3702.25, "- (applause) after an hour")])
    assert lyrics.parse_vtt(text) == [(1.0, 3.0, ""), (61.5, 64.0, "first & second third line"), (3700.0, 3702.25, "after an hour")]


def test_vtt_without_hours_and_with_cue_settings_is_read():
    text = "WEBVTT\n\n1\n00:05.000 --> 00:07.500 align:start position:0%\nla la\n"
    assert lyrics.parse_vtt(text) == [(5.0, 7.5, "la la")]


def test_the_same_words_twice_running_are_one_line():
    assert lyrics.parse_vtt(_vtt([(1, 2, "again"), (2, 3, "again"), (9, 10, "again")])) == [(1.0, 3.0, "again"), (9.0, 10.0, "again")]


def test_backing_vocals_in_brackets_are_kept_but_notes_about_the_sound_are_not():
    assert lyrics.clean_caption("hold on (hold on)") == "hold on (hold on)"
    assert lyrics.clean_caption("(Music)") == ""
    assert lyrics.clean_caption("\uff3b\u97f3\u697d\uff3d") == ""
    assert lyrics.clean_caption(">> oh yeah") == "oh yeah"


def test_captions_over_the_singing_become_timed_lyrics():
    found, language = lyrics.from_captions({"en": _vtt(_SONG)}, _SINGING)
    assert language == "en"
    assert found.lines[0] == "made up line number one" and len(found.lines) == 8
    assert found.starts == [start for start, _, _ in _SONG]
    assert found.same_length and found.duration is None
    # Each line ends where its caption leaves the screen, a second before the next.
    assert 13.0 in found.bounds and 14.0 in found.bounds


def test_captions_that_are_not_over_the_singing_are_not_lyrics():
    talk = [(100 + 4 * i, 103 + 4 * i, text) for i, (_, _, text) in enumerate(_SONG)]
    assert lyrics.from_captions({"en": _vtt(talk)}, _SINGING) is None
    # Only the first verse: the rest of the singing would go by with nothing on screen.
    assert lyrics.from_captions({"en": _vtt(_SONG[:6])}, _SINGING + [(60 + 4 * i, 63 + 4 * i) for i in range(12)]) is None
    # Too few lines to be a song.
    assert lyrics.from_captions({"en": _vtt(_SONG[:3])}, _SINGING[:3]) is None


def test_a_translation_is_not_taken_for_the_lyrics():
    tracks = {"es": _vtt(_SONG), "en": _vtt(_SONG)}
    assert lyrics.from_captions(tracks, _SINGING, sung_language="en")[1] == "en"
    assert lyrics.from_captions({"es": _vtt(_SONG)}, _SINGING, sung_language="en") is None
    assert lyrics.from_captions({"en-GB": _vtt(_SONG)}, _SINGING, sung_language="en")[1] == "en-GB"
    # Unheard: the video's own language decides; with neither, only a lone track is trusted.
    assert lyrics.from_captions(tracks, _SINGING, video_language="es-419")[1] == "es"
    assert lyrics.from_captions(tracks, _SINGING) is None
    assert lyrics.from_captions({"es": _vtt(_SONG)}, _SINGING)[1] == "es"


def test_with_plain_lyrics_known_the_captions_must_match_them():
    plain = [text for _, _, text in _SONG]
    assert lyrics.from_captions({"fr": _vtt(_SONG)}, _SINGING, sung_language="en", plain=plain)[1] == "fr"
    other = [(a, b, f"quite different words here {i}") for i, (a, b, _) in enumerate(_SONG)]
    assert lyrics.from_captions({"en": _vtt(other)}, _SINGING, sung_language="en", plain=plain) is None


def test_only_uploaded_captions_are_asked_for_the_videos_own_language_first():
    info = {"language": "ja", "subtitles": {"en": [{"ext": "vtt"}], "ja": [{"ext": "vtt"}], "live_chat": [{"ext": "json"}], "de": []}, "automatic_captions": {"fr": [{"ext": "vtt"}]}}
    assert caption_languages(info) == ["ja", "en"]
    assert caption_languages({"automatic_captions": {"en": [{"ext": "vtt"}]}}) == []


def _build(monkeypatch, found, captions):
    monkeypatch.setattr(lyrics, "lookup", lambda *args: found)
    return lyrics.build(None, "Song", "Artist", 60.0, _SINGING, lambda *args: None, use_whisper=False, captions=captions)


def test_build_uses_captions_when_the_database_has_nothing(monkeypatch):
    data = _build(monkeypatch, None, {"en": _vtt(_SONG)})
    assert data["source"] == "captions-timed" and data["language"] == "en"
    assert [line["start"] for line in data["lines"]][:2] == [10.12, 14.12]  # moved onto the moment the voice comes in
    assert "".join(word["text"] for word in data["lines"][0]["words"]).strip() == "made up line number one"


def test_build_uses_captions_over_plain_lyrics_and_keeps_the_songs_name(monkeypatch):
    plain = lyrics.Found(lines=[text for _, _, text in _SONG], title="Proper Name", artist="Proper Artist")
    data = _build(monkeypatch, plain, {"en": _vtt(_SONG)})
    assert data["source"] == "captions-timed" and data["matchedTitle"] == "Proper Name"


def test_build_prefers_the_databases_timed_lyrics_to_captions(monkeypatch):
    starts = [float(start) for start, _, _ in _SONG]
    timed = lyrics.Found(lines=["database line"] * 8, starts=starts, bounds=starts, raw_starts=starts, raw_bounds=starts, same_length=True)
    assert _build(monkeypatch, timed, {"en": _vtt(_SONG)})["source"] == "lookup-timed"


def test_build_ignores_captions_that_fail_the_check(monkeypatch):
    talk = [(100 + 4 * i, 103 + 4 * i, text) for i, (_, _, text) in enumerate(_SONG)]
    assert _build(monkeypatch, None, {"en": _vtt(talk)})["source"] == "none"


def test_a_video_address_is_only_made_from_a_well_formed_id():
    assert video_url("-yIEMduRXk_") == "https://www.youtube.com/watch?v=-yIEMduRXk_"
    for bad in ["--exec=rm -rf", "short", "abcdefghijk&x=1", "https://example.com/", None, 12345678901]:
        assert video_url(bad) is None


def test_captions_are_never_treated_as_another_edit_of_the_song():
    # Whisper puts the second half 8.8 s early. For the database that means a different edit; captions
    # were timed against this very video, so they stay where they are.
    raw = [13.0 + 7.0 * i for i in range(10)] + [105.0 + 7.0 * i for i in range(10)]
    sung = [t + 0.1 for t in raw[:10]] + [t - 8.8 for t in raw[10:]]
    found = _found(raw)
    found.this_recording = True
    lyrics.settle_line_times(found, _aligned(sung), _repetitive(raw, sung), duration=294.0, music_start=0.5)
    assert all(abs(start - at) <= 0.5 for start, at in zip(found.starts, raw))


def test_captions_are_moved_a_little_to_meet_the_voice_but_not_far():
    raw = [10.0 + 6.0 * i for i in range(12)]
    for late, moved in [(0.5, True), (3.0, False)]:
        found = _found(raw)
        found.this_recording = True
        sung = [t + late for t in raw]
        lyrics.settle_line_times(found, _aligned(sung), [(t, t + 3.0) for t in sung], duration=120.0, music_start=0.5)
        assert (abs(found.starts[0] - raw[0]) > 0.2) == moved
