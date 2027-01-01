# The Open Karaoke page

A landing page for the app: what it does, a taste of it to try, the real
screenshots, what stays on your computer, and where to download it.

It is plain HTML, CSS and JavaScript with no build step and no dependencies,
and it does not use the app's build. Everything it needs is in this folder, so
it can be served by any static host.

## Looking at it

The scripts are modules, which browsers only load over http, so open it
through a small server rather than by double-clicking `index.html`:

```bash
cd site && python3 -m http.server 4173
```

Then open <http://127.0.0.1:4173>.

## What is here

| File | What it is |
| --- | --- |
| `index.html` | The whole page. It reads fine with scripts off; the demos need them. |
| `css/site.css` | The look: the app's winter night, ice-edged panels, gold as the one warm colour. |
| `js/sky.js` | The sky: stars, snow, the snow bank along the bottom of the window, gusts and the snowman. Ported from the app's `src/renderer/src/Sky.tsx`. |
| `js/stage.js` | The singing screen to try: melody bars, the voice line, lyrics that fill in, Easy and Hard, the key, the score. Judged by the same rules as `src/shared/scoring.ts`. |
| `js/pitch.js` | Works out a pitch from the microphone, inside the page, for the optional Microphone mode. |
| `js/remote.js` | The pretend phone remote and big screen. |
| `js/main.js` | Starts the parts, and the small things: result tabs, languages, furigana, the picture viewer. |
| `media/` | Screenshots, the demo clip and the brand art, compressed for the web. |

## Keeping it true

- **The demo's song.** The tune is Beethoven's "Ode to Joy" (1824) and the
  words were written for this page. Do not put a real song's lyrics, a
  recording, an artist's picture or a video thumbnail on the page.
- **The pictures** come from `docs/media` (made by `scripts/readme-media`) and
  from the same demo copy of the app: Galaxy, Warm up, the editor, History,
  Save cover and Home were photographed there by hand. After the app's look
  changes, take them again and convert them:

  ```bash
  cwebp -q 80 -resize 1280 0 docs/media/stage.jpg -o site/media/stage.webp
  ```

  The phone pictures are 480 wide; the mascot's poses (`build/brand/poses`)
  are 360 wide.
- **The words in eight languages** in `js/main.js` are copied from
  `src/shared/locales`. If those strings change, change them here too.
- **The claims.** Everything the page says about the app should be true of the
  released app; the project's `README.md` is the reference. The page links to
  the latest release rather than naming a version, so a release needs no
  change here.

## Hosting it

Nothing here publishes the page. Two ways it could be hosted:

- **Cloudflare Pages:** connect the repository, leave the build command empty,
  and set the build output directory to `site`.
- **GitHub Pages:** Pages serves a branch's root or `/docs` by itself, so a
  folder called `site` needs a short GitHub Actions workflow that uploads
  `site` with `actions/upload-pages-artifact` and deploys it with
  `actions/deploy-pages` (set Pages' source to "GitHub Actions" in the
  repository settings).

All the page's links to its own files are relative, so it works at a domain's
root or under a path such as `/open-karaoke/`.
