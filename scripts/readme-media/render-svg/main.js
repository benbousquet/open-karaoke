// Renders an SVG file to a PNG with a transparent background: electron . in.svg out.png size
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const [svgFile, pngFile, sizeText] = process.argv.slice(-3)
const size = Number(sizeText)
app.setPath('userData', path.join(require('node:os').tmpdir(), 'song-star-render-svg')) // keep its scratch files out of the project
app.dock?.hide()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: size, height: size, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } })
  const svg = fs.readFileSync(svgFile, 'utf8')
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;background:transparent;overflow:hidden">${svg}</body>`))
  await new Promise((r) => setTimeout(r, 400))
  const image = await win.webContents.capturePage()
  fs.writeFileSync(pngFile, image.resize({ width: size, height: size }).toPNG())
  app.quit()
})
