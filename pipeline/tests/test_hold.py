"""The app asking a song being made to wait (its efficiency mode, while someone sings).

The other half of this promise is src/main/hold.ts, which writes the file.
"""

import io
import json
import os
import time

import pytest

from utabako_pipeline import progress


@pytest.fixture
def channel(monkeypatch):
    out = io.StringIO()
    monkeypatch.setattr(progress, "_channel", out)
    return out


@pytest.fixture
def hold_file(tmp_path, monkeypatch):
    path = tmp_path / "processing-hold"
    monkeypatch.setenv("UTABAKO_HOLD_FILE", str(path))
    return path


def test_no_hold_when_the_app_names_no_file(monkeypatch):
    monkeypatch.delenv("UTABAKO_HOLD_FILE", raising=False)
    assert progress.held() is False
    assert progress.wait_while_held() == 0.0


def test_no_hold_when_the_file_is_not_there(hold_file):
    assert progress.held() is False


def test_held_while_the_file_is_fresh(hold_file):
    hold_file.write_text("now")
    assert progress.held() is True


def test_a_stale_file_is_an_app_that_went_away(hold_file):
    hold_file.write_text("long ago")
    old = time.time() - progress.HOLD_STALE_SECONDS - 5
    os.utime(hold_file, (old, old))
    assert progress.held() is False


def test_waits_until_the_file_goes_and_says_so(hold_file, channel):
    hold_file.write_text("now")
    naps = []

    def nap(seconds):
        naps.append(seconds)
        if len(naps) == 3:
            hold_file.unlink()

    progress.wait_while_held(sleep=nap)
    assert len(naps) == 3
    lines = [json.loads(line) for line in channel.getvalue().splitlines()]
    assert lines == [{"type": "held", "held": True}, {"type": "held", "held": False}]


def test_stops_waiting_when_the_app_stops_renewing(hold_file, channel):
    hold_file.write_text("now")

    def nap(_seconds):
        # Time passes and nobody touches the file: the app has gone.
        old = time.time() - progress.HOLD_STALE_SECONDS - 1
        os.utime(hold_file, (old, old))

    progress.wait_while_held(sleep=nap)
    assert hold_file.exists()  # still there, but no longer believed


def test_every_progress_report_is_a_checkpoint(hold_file, channel):
    hold_file.write_text("now")
    waited = []
    original = progress.wait_while_held

    def watch():
        waited.append(True)
        hold_file.unlink(missing_ok=True)
        return original()

    progress.wait_while_held = watch
    try:
        progress.report("separate", 0.5, "Removing vocals")
    finally:
        progress.wait_while_held = original
    assert waited == [True]
    assert json.loads(channel.getvalue().splitlines()[-1])["stage"] == "separate"


def test_gentle_only_when_asked(monkeypatch):
    monkeypatch.delenv("UTABAKO_GENTLE", raising=False)
    assert progress.be_gentle() is False


def test_gentle_lowers_the_priority(monkeypatch):
    if os.name == "nt":
        pytest.skip("priority classes are checked on Windows by hand")
    monkeypatch.setenv("UTABAKO_GENTLE", "1")
    asked = []
    monkeypatch.setattr(os, "nice", lambda by: asked.append(by) or by)
    assert progress.be_gentle() is True
    assert asked == [10]
