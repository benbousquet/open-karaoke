// Runs the app's own built code for screenshots, with three differences:
// it never asks the system for the real microphone (the page is given a
// pretend singer instead, see ../singer.js), it makes no sound, and it can
// open the phone remote in a phone-sized window. Nothing in the app itself is
// changed. `run.sh` copies this folder somewhere temporary and starts it there.
const path = require('node:path')
const { app, systemPreferences, BrowserWindow } = require('electron')

systemPreferences.askForMediaAccess = async () => true

let first = true
app.on('browser-window-created', (_event, win) => {
  win.webContents.setAudioMuted(true)
  if (first) win.once('ready-to-show', () => win.setPosition(60, 60))
  first = false
})

// The capture script asks for the phone window by logging a line from the page.
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (details) => {
    const text = details.message ?? ''
    if (!text.startsWith('DEMO-OPEN-PHONE ')) return
    const phone = new BrowserWindow({ width: 390, height: 800, x: 1460, y: 60, useContentSize: true, webPreferences: { partition: 'phone-' + Date.now() } })
    void phone.loadURL(text.split(' ')[1])
  })
})

require(path.join(process.env.SONG_STAR_ROOT, 'out/main/index.js'))
