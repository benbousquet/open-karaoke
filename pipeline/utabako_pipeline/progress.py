"""The pipeline's only output channel: one JSON object per line.

The Electron app reads these lines to drive its progress bar. Libraries we
call (tqdm, whisper, demucs) like to print, so `claim_stdout` moves the real
stdout to a private handle and points fd 1 at stderr. Nothing but `emit` can
then reach the app.
"""

from __future__ import annotations

import json
import os
import sys
import time
from typing import Any, Callable, TextIO

# Share of the total run each stage takes, used for the overall percentage.
STAGES: list[tuple[str, float]] = [
    ("download", 0.15),
    ("separate", 0.45),
    ("melody", 0.15),
    ("lyrics", 0.22),
    ("package", 0.03),
]

_channel: TextIO = sys.stdout


def claim_stdout() -> None:
    global _channel
    _channel = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr


def emit(obj: dict[str, Any]) -> None:
    _channel.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _channel.flush()


def overall(stage: str, fraction: float) -> float:
    done = 0.0
    for name, weight in STAGES:
        if name == stage:
            return done + weight * min(max(fraction, 0.0), 1.0)
        done += weight
    return done


# ---- being asked to wait
#
# The app can ask a song being made to pause (its efficiency mode does, while
# someone is singing). It does so with a file, named in UTABAKO_HOLD_FILE,
# because a file works the same on every system: while the file is there and
# fresh, the work waits at its next checkpoint, which is every progress report.
# The app rewrites the file every few seconds for as long as it wants the hold.
# A file that has not been touched for HOLD_STALE_SECONDS belongs to an app
# that has gone away, and is ignored, so nothing waits for ever.

HOLD_STALE_SECONDS = 30.0
HOLD_POLL_SECONDS = 0.5


def held(now: float | None = None) -> bool:
    """Whether the app is asking the work to wait right now."""
    name = os.environ.get("UTABAKO_HOLD_FILE")
    if not name:
        return False
    try:
        touched = os.stat(name).st_mtime
    except OSError:
        return False  # no file: no hold
    return (time.time() if now is None else now) - touched < HOLD_STALE_SECONDS


def wait_while_held(sleep: Callable[[float], None] = time.sleep) -> float:
    """Wait for as long as the app asks. Returns how long that was, in seconds."""
    if not held():
        return 0.0
    began = time.monotonic()
    emit({"type": "held", "held": True})
    while held():
        sleep(HOLD_POLL_SECONDS)
    emit({"type": "held", "held": False})
    return time.monotonic() - began


def be_gentle() -> bool:
    """Run at low priority if the app asked (UTABAKO_GENTLE), so that singing comes first.

    Programs started from here (ffmpeg, the downloader) inherit it. Returns
    whether the priority was lowered.
    """
    if os.environ.get("UTABAKO_GENTLE") != "1":
        return False
    try:
        if sys.platform == "win32":
            import ctypes

            BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
            kernel = ctypes.windll.kernel32  # type: ignore[attr-defined]
            return bool(kernel.SetPriorityClass(kernel.GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS))
        os.nice(10)
        return True
    except Exception:  # a priority is a courtesy: the song is made either way
        return False


def report(stage: str, fraction: float, message: str | None = None) -> None:
    wait_while_held()
    emit(
        {
            "type": "progress",
            "stage": stage,
            "stagePct": round(min(max(fraction, 0.0), 1.0), 3),
            "pct": round(overall(stage, fraction), 3),
            "message": message,
        }
    )
