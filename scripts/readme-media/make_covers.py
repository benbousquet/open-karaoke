"""Draws a cover for each demo song as an SVG file: a gradient and a simple shape.

    python3 make_covers.py <out-dir>
"""
import sys
from pathlib import Path

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
covers = {
    "demo-twinkle": ("#1b1464", "#6a3df0", "#ffd86b", "star"),
    "demo-auldlang": ("#0b3d4f", "#1fa28a", "#fff1c9", "rings"),
    "demo-odetojoy": ("#5a1030", "#e2542f", "#ffe9b8", "rays"),
    "demo-sakura": ("#7a2350", "#f39ab7", "#fff5f8", "petals"),
    "demo-amazing": ("#10224f", "#4f8fe8", "#eef5ff", "dawn"),
    "demo-greensl": ("#0f3b24", "#58b368", "#f3ffe1", "leaves"),
}
star = "M0 -100l23 61 65 3-51 41 18 63L0 132l-55 36 18-63-51-41 65-3z"
for name, (dark, light, ink, motif) in covers.items():
    if motif == "star":
        art = "".join(f"<path d='{star}' transform='translate({x} {y}) scale({s})' fill='{ink}' opacity='{o}'/>" for x, y, s, o in [(300, 290, 1.25, 1), (120, 180, 0.3, 0.6), (480, 400, 0.26, 0.55), (470, 170, 0.16, 0.5), (140, 410, 0.14, 0.45)])
    elif motif == "rings":
        art = "".join(f"<circle cx='300' cy='300' r='{r}' fill='none' stroke='{ink}' stroke-width='14' opacity='{0.95 - i * 0.2}'/>" for i, r in enumerate([50, 105, 160, 215])) + f"<circle cx='300' cy='300' r='18' fill='{ink}'/>"
    elif motif == "rays":
        art = "".join(f"<rect x='292' y='60' width='16' height='150' rx='8' fill='{ink}' opacity='0.7' transform='rotate({a} 300 300)'/>" for a in range(0, 360, 30)) + f"<circle cx='300' cy='300' r='78' fill='{ink}'/>"
    elif motif == "dawn":
        art = "".join(f"<circle cx='300' cy='420' r='{r}' fill='{ink}' opacity='{o}'/>" for r, o in [(260, 0.12), (190, 0.18), (120, 0.9)]) + f"<rect x='0' y='420' width='600' height='180' fill='{dark}' opacity='0.85'/>"
    elif motif == "leaves":
        art = "".join(f"<path d='M300 300c-40 -70 -40 -140 0 -200c40 60 40 130 0 200z' fill='{ink}' opacity='0.9' transform='rotate({a} 300 300)'/>" for a in range(0, 360, 60))
    else:
        art = "".join(f"<ellipse cx='300' cy='185' rx='52' ry='98' fill='{ink}' opacity='0.92' transform='rotate({a} 300 300)'/>" for a in range(0, 360, 72)) + "<circle cx='300' cy='300' r='30' fill='#f8c94e'/>"
    (out / f"{name}.svg").write_text(f"""<svg xmlns='http://www.w3.org/2000/svg' width='600' height='600' viewBox='0 0 600 600'>
<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='{dark}'/><stop offset='1' stop-color='{light}'/></linearGradient></defs>
<rect width='600' height='600' fill='url(#g)'/>{art}</svg>""")
