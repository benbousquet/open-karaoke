"""Fills a fresh settings folder with a believable evening's scores."""
import json, sys
from pathlib import Path
profile = Path(sys.argv[1]); profile.mkdir(parents=True, exist_ok=True)
tops = {"demo-twinkle": [("Alex", 91.337, 0), ("Mika", 84.112, 0), ("Sam", 80.905, -2), ("Jo", 72.4, 0)],
        "demo-auldlang": [("Sam", 88.642, 0), ("Dana", 86.01, 2), ("Alex", 79.333, 0)],
        "demo-odetojoy": [("Mika", 95.208, 0), ("Riko", 90.117, 0), ("Jo", 77.75, -3), ("Sam", 70.021, 0)],
        "demo-sakura": [("Riko", 93.456, 0), ("Mika", 89.9, 1), ("Alex", 81.264, 0)],
        "demo-amazing": [("Dana", 90.731, 0), ("Jo", 83.5, -2)],
        "demo-greensl": [("Jo", 86.94, 0), ("Sam", 85.302, 0), ("Riko", 78.618, 2), ("Alex", 74.0, 0), ("Mika", 69.875, 0)]}
scores, day = {}, 0
for song, best in tops.items():
    entries = []
    for singer, score, key in best:
        day += 1
        entries.append({"singer": singer, "score": score, "at": f"2026-12-{4 + day:02d}T20:{10 + day:02d}:00.000Z", "key": key})
    scores[song] = {"plays": len(entries) + 2, "best": entries, "recent": sorted(entries, key=lambda e: e["at"], reverse=True)}
(profile / "scores.json").write_text(json.dumps(scores))
for name in ("history.json", "keys.json", "settings.json"):
    (profile / name).unlink(missing_ok=True)
