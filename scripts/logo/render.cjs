// Draws an SVG into a see-through window and saves it as a PNG of the given size.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const [svg, out, size] = process.argv.slice(-3)
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const n = Number(size)
  const win = new BrowserWindow({ width: n, height: n, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } })
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden"><img src="data:image/svg+xml;base64,${fs.readFileSync(svg).toString('base64')}" width="${n}" height="${n}"></body></html>`
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'))
  await new Promise((r) => setTimeout(r, 600))
  const image = (await win.webContents.capturePage()).resize({ width: n, height: n, quality: 'best' })
  fs.writeFileSync(out, image.toPNG())
  app.quit()
})
