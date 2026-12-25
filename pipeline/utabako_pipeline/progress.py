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
from typing import Any, TextIO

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


def report(stage: str, fraction: float, message: str | None = None) -> None:
    emit(
        {
            "type": "progress",
            "stage": stage,
            "stagePct": round(min(max(fraction, 0.0), 1.0), 3),
            "pct": round(overall(stage, fraction), 3),
            "message": message,
        }
    )
