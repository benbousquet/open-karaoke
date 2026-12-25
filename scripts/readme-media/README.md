# README pictures

`run.sh` takes every screenshot in the project's README, and the demo clip,
again. Run it after the look of the app changes:

```bash
scripts/readme-media/run.sh
```

It needs macOS or Linux, `uv`, and the song processor's libraries installed
(`cd pipeline && uv sync`). A silent window appears for about three minutes
while it works. Your own songs, scores and settings are not used or changed.

| File | What it does |
| --- | --- |
| `make_covers.py`, `make_library.py` | Make six traditional songs as `.uta` files: melody, timed lyrics, synthesised backing and guide vocal, and a drawn cover. Nothing in them is anyone else's recording or artwork. |
| `seed.py` | Fills an empty settings folder with scores, so the boards have names on them. |
| `app/main.js` | Starts the app's own built code with no sound and no request for the real microphone. |
| `singer.js` | Stands in for the microphone inside the window: a tone that follows the melody, a little late, a little off, with vibrato on long notes and a few wrong notes. |
| `capture.mjs` | Clicks through the app and the phone remote, saving screenshots and a recording of one song. |
| `make-media.mjs` | Shrinks the screenshots and turns the recording into `demo.mp4` and `demo.gif`. |

If a button's wording changes, `capture.mjs` stops and names the button it
could not find; update the name there.
