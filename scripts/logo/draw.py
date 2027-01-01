import math, pathlib
def flake(cx, cy, r, w, op):
    out = []
    for k in range(6):
        a = math.radians(60 * k - 90)
        ex, ey = cx + r * math.cos(a), cy + r * math.sin(a)
        out.append(f'M{cx:.1f} {cy:.1f}L{ex:.1f} {ey:.1f}')
        for frac in (0.55, 0.8):
            bx, by = cx + r * frac * math.cos(a), cy + r * frac * math.sin(a)
            for side in (-1, 1):
                b = a + side * math.radians(52)
                l = r * (0.3 if frac < 0.7 else 0.2)
                out.append(f'M{bx:.1f} {by:.1f}L{bx + l * math.cos(b):.1f} {by + l * math.sin(b):.1f}')
    return f'<path d="{"".join(out)}" fill="none" stroke="#eaf6ff" stroke-width="{w}" stroke-linecap="round" opacity="{op}"/>'
def spark(x, y, r, op=0.95):
    k = r * 0.16
    return f'<path d="M{x} {y-r}Q{x+k} {y-k} {x+r} {y}Q{x+k} {y+k} {x} {y+r}Q{x-k} {y+k} {x-r} {y}Q{x-k} {y-k} {x} {y-r}Z" fill="#ffffff" opacity="{op}"/>'
C = (0, -150)
V = [(0, -300), (130, -225), (130, -75), (0, 0), (-130, -75), (-130, -225)]
SHADE = ['#dff3ff', '#7fc6f6', '#3d8fd8', '#5aa9e6', '#a9dcfb', '#f4fbff']   # facet between V[i] and V[i+1]
facets = ''.join(f'<path d="M{C[0]} {C[1]}L{V[i][0]} {V[i][1]}L{V[(i+1)%6][0]} {V[(i+1)%6][1]}Z" fill="{SHADE[i]}"/>' for i in range(6))
inner = ' '.join(f'{C[0] + (x - C[0]) * 0.52:.1f},{C[1] + (y - C[1]) * 0.52:.1f}' for x, y in V)
snow = [(236, 250, 5, .9), (300, 420, 4, .7), (190, 520, 6, .85), (410, 190, 4, .6), (780, 250, 6, .9), (850, 420, 4, .7), (760, 620, 5, .8), (330, 610, 4, .7), (600, 160, 3.5, .6), (868, 660, 3.5, .6), (160, 330, 3.5, .6), (470, 690, 3.5, .55)]
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <!-- Open Karaoke's mark: a microphone cut from ice, standing in a snow drift on the
       longest night, with the low solstice sun behind the hill. The tile sits inside
       a margin, as macOS icons do. Drawn by scripts/logo/draw.py; rendered to icon.png.
       The small one-colour version is BrandIcon in src/renderer/src/icons.tsx and the
       brand mark in resources/remote/index.html. -->
  <defs>
    <linearGradient id="sky" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#123a66"/>
      <stop offset="0.5" stop-color="#081d36"/>
      <stop offset="1" stop-color="#030b17"/>
    </linearGradient>
    <radialGradient id="aurora" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#58d6e6" stop-opacity="0.38"/>
      <stop offset="1" stop-color="#58d6e6" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#ffe9a8" stop-opacity="0.8"/>
      <stop offset="0.3" stop-color="#ffc861" stop-opacity="0.34"/>
      <stop offset="0.65" stop-color="#f7a23c" stop-opacity="0.1"/>
      <stop offset="1" stop-color="#f7a23c" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#8fd4ff" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#8fd4ff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="disc" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffbe6"/>
      <stop offset="1" stop-color="#ffd25e"/>
    </linearGradient>
    <linearGradient id="cap" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#d3e9fb"/>
    </linearGradient>
    <linearGradient id="ribbon" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#6ff0d8" stop-opacity="0"/>
      <stop offset="0.45" stop-color="#6ff0d8" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#7fc6f6" stop-opacity="0"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="16"/></filter>
    <filter id="shade" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="9"/></filter>
    <linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#9cc6ea"/>
      <stop offset="1" stop-color="#4f86bd"/>
    </linearGradient>
    <linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#bcdcf7"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.4"/>
      <stop offset="0.5" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#sky)"/>
  <g clip-path="url(#tile)">
    <ellipse cx="760" cy="230" rx="430" ry="250" fill="url(#aurora)"/>
    <path d="M150 300C300 200 470 250 620 190C740 142 850 170 940 140" stroke="url(#ribbon)" stroke-width="54" fill="none" stroke-linecap="round" filter="url(#soft)"/>
    <path d="M120 380C280 300 430 340 560 292" stroke="url(#ribbon)" stroke-width="30" fill="none" stroke-linecap="round" filter="url(#soft)" opacity="0.7"/>
    <circle cx="690" cy="770" r="300" fill="url(#sun)"/>
    <circle cx="690" cy="772" r="62" fill="url(#disc)"/>
    {''.join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#ffffff" opacity="{o}"/>' for x, y, r, o in snow)}
    {flake(238, 372, 56, 7, 0.9)}
    {flake(812, 520, 40, 6, 0.8)}
    {flake(420, 300, 24, 4.5, 0.6)}
    <path d="M100 742C250 690 420 700 560 748C700 796 820 770 924 716L924 924L100 924Z" fill="url(#far)"/>
    <circle cx="590" cy="380" r="300" fill="url(#glow)"/>
    <!-- The microphone: a six-sided crystal for a head, an icicle for a handle. -->
    <g transform="translate(512 500) rotate(28)" stroke-linejoin="round">
      <path d="M-46 44L0 44L0 372L-15 336Z" fill="#a9dcfb"/>
      <path d="M0 44L46 44L15 336L0 372Z" fill="#3d8fd8"/>
      <path d="M-30 60L-8 60L-8 300Z" fill="#ffffff" opacity="0.55"/>
      <path d="M-62 -10L62 -10L50 46L-50 46Z" fill="#1f5f9f"/>
      <path d="M-62 -10L62 -10L59 6L-59 6Z" fill="#7fc6f6"/>
      {facets}
      <polygon points="{inner}" fill="#ffffff" opacity="0.22"/>
      <polygon points="{' '.join(f'{x},{y}' for x, y in V)}" fill="none" stroke="#ffffff" stroke-width="7" opacity="0.75"/>
      <path d="M-130 -75L-130 -225L0 -300" stroke="#ffffff" stroke-width="9" fill="none" stroke-linecap="round" opacity="0.95"/>
      <path d="M-92 -96L-92 -204L-20 -246" stroke="#ffffff" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.55"/>
      <path d="M0 -150L0 -300M0 -150L130 -75M0 -150L-130 -75M0 -150L0 0M0 -150L130 -225M0 -150L-130 -225" stroke="#ffffff" stroke-width="3.5" opacity="0.5" fill="none"/>
    </g>
    <!-- Snow settled on top of the crystal. -->
    <path d="M474 264C458 238 488 214 518 216C540 186 612 176 648 198C680 198 704 222 716 252C734 284 752 320 754 350C756 374 736 380 726 364L654 240L504 246C498 264 482 274 474 264Z" fill="url(#cap)"/>
    <path d="M530 226C560 206 610 202 640 214" stroke="#ffffff" stroke-width="9" fill="none" stroke-linecap="round"/>
    <path d="M506 250L654 244L724 358" stroke="#9fc8ec" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.75"/>
    {spark(470, 388, 44)}
    {spark(690, 470, 24, 0.85)}
    <ellipse cx="300" cy="812" rx="120" ry="20" fill="#2d5f94" opacity="0.45" filter="url(#shade)"/>
    <path d="M100 836C230 770 330 772 440 812C560 856 720 850 924 780L924 924L100 924Z" fill="url(#near)"/>
    <path d="M292 826C300 792 330 776 356 780C386 782 408 800 412 826Z" fill="#ffffff"/>
    <path d="M160 846C220 820 262 814 300 818" stroke="#ffffff" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.9"/>
    <path d="M560 868C640 872 730 862 800 842" stroke="#a9cdee" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.6"/>
  </g>
  <rect x="104" y="104" width="816" height="816" rx="182" fill="none" stroke="url(#shine)" stroke-width="8"/>
</svg>
'''
(pathlib.Path(__file__).resolve().parents[2] / 'build' / 'icon.svg').write_text(svg)
