/**
 * Makes every picture the project uses from the three pieces of brand art in
 * build/brand/ (the app icon, the mascot, and the mascot with the name) and
 * the mascot's other poses in build/brand/poses/.
 *
 *   node_modules/.bin/electron scripts/brand/make.cjs
 *
 * Run it again after replacing any of the three.
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', '..')
const art = (name) => `data:image/webp;base64,${fs.readFileSync(path.join(root, 'build', 'brand', `${name}.webp`)).toString('base64')}`

/** What to make: the source art, where it goes, its size, and how it is placed. */
const OUTPUTS = [
  // The app icon: the art as a rounded tile inside a margin, as macOS icons are drawn.
  { from: 'icon', to: 'build/icon.png', width: 1024, height: 1024, type: 'image/png', tile: { inset: 100, radius: 186 } },
  // The same art, square, for the mark beside the app's name (the page rounds its corners).
  { from: 'icon', to: 'src/renderer/src/assets/brand/icon.png', width: 192, height: 192, type: 'image/png' },
  { from: 'mascot', to: 'src/renderer/src/assets/brand/mascot.webp', width: 640, height: 640, type: 'image/webp' },
  { from: 'wordmark', to: 'docs/media/brand.webp', width: 1280, height: 427, type: 'image/webp' },
  // The icon, small, for the phone remote: it is written into the remote's one file, so it has to be light.
  { from: 'icon', to: 'src/remote/assets/brand-icon.webp', width: 96, height: 96, type: 'image/webp' },
  // The mascot with the name, for the top of the app's sidebar.
  { from: 'wordmark', to: 'src/renderer/src/assets/brand/wordmark.webp', width: 720, height: 240, type: 'image/webp' },
  // The mascot's other poses, each for a moment in the app (see Mascot in src/renderer/src/Mascot.tsx).
  ...['search', 'success', 'listen', 'unplugged', 'gear', 'wave', 'think', 'error'].map((pose) => ({
    from: `poses/${pose}`,
    to: `src/renderer/src/assets/brand/poses/${pose}.webp`,
    width: 360,
    height: 360,
    type: 'image/webp',
  })),
]

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<body></body>')
  for (const output of OUTPUTS) {
    const data = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const image = new Image()
      image.onerror = () => reject(new Error('could not read the art'))
      image.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = ${output.width}
        canvas.height = ${output.height}
        const c = canvas.getContext('2d')
        c.imageSmoothingQuality = 'high'
        const tile = ${JSON.stringify(output.tile ?? null)}
        if (tile) {
          const side = canvas.width - tile.inset * 2
          c.beginPath()
          c.roundRect(tile.inset, tile.inset, side, side, tile.radius)
          c.clip()
          c.drawImage(image, tile.inset, tile.inset, side, side)
        } else {
          c.drawImage(image, 0, 0, canvas.width, canvas.height)
        }
        resolve(canvas.toDataURL(${JSON.stringify(output.type)}, 0.92))
      }
      image.src = ${JSON.stringify(art(output.from))}
    })`)
    const file = path.join(root, output.to)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'))
    console.log(`${output.to}  ${output.width}x${output.height}`)
  }
  app.quit()
})
