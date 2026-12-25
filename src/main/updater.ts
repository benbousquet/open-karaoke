import { execFile } from 'node:child_process'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'

/**
 * Keeps an installed copy of the app up to date from its GitHub releases.
 *
 * Each release carries a small description of itself (`latest*.yml`, written
 * by the packager; which repository to ask is in electron-builder.yml). The
 * app reads the newest one and compares versions. What happens next depends
 * on whether this copy is able to replace itself:
 *
 * - Windows, and the Linux AppImage: the new version is downloaded quietly,
 *   then the app asks to restart. Saying "later" installs it on the next quit.
 * - macOS only lets an app replace itself if it was signed with an Apple
 *   Developer ID. Until the builds are signed, and for the Linux .deb, the
 *   app says a new version exists and opens its download page instead.
 *
 * Nothing is ever shown while someone is singing or a song is being made.
 */

const DOWNLOAD_PAGE = 'https://github.com/benbousquet/song-star/releases/latest'
const FIRST_CHECK_MS = 15_000
const CHECK_EVERY_MS = 6 * 60 * 60_000
const ASK_AGAIN_MS = 30_000

// TODO(i18n): these belong with the rest of the app's text once the main
// process can read the language the window is using.
const TEXT = {
  available: (next: string, current: string) => ({
    message: `Song Star ${next} is available`,
    detail: `You have ${current}. The download page has the new version; install it over this one and your songs and scores stay where they are.`,
    yes: 'Open download page',
    no: 'Later',
  }),
  ready: (next: string) => ({
    message: `Song Star ${next} is ready`,
    detail: 'Restart to finish updating. If you would rather not right now, it is installed the next time you quit.',
    yes: 'Restart now',
    no: 'Later',
  }),
}

export interface UpdateHooks {
  window: () => BrowserWindow | null
  /** True while a dialog would be in the way: a song is playing, or one is being processed. */
  busy: () => boolean
}

/** Whether this copy of the app can swap itself for a newer one. */
function canInstallItself(): Promise<boolean> {
  if (process.platform === 'win32') return Promise.resolve(true)
  if (process.platform === 'linux') return Promise.resolve(Boolean(process.env.APPIMAGE))
  // macOS: `codesign` names the team that signed the app, or says there is none.
  return new Promise((resolve) => {
    execFile('/usr/bin/codesign', ['-dv', app.getPath('exe')], (error, _stdout, stderr) => {
      resolve(!error && /^TeamIdentifier=(?!not set)/m.test(stderr))
    })
  })
}

export function startUpdates(hooks: UpdateHooks): void {
  // Run from source there is nothing to update: `git pull` does that.
  if (!app.isPackaged) return

  autoUpdater.autoDownload = false // decided per platform below
  autoUpdater.autoInstallOnAppQuit = true
  const offered = new Set<string>() // versions already asked about since the app started

  /** Ask a yes/no question once nobody is singing. Resolves true for yes. */
  const ask = (key: string, text: { message: string; detail: string; yes: string; no: string }): Promise<boolean> =>
    new Promise((resolve) => {
      if (offered.has(key)) return resolve(false)
      offered.add(key)
      const attempt = (): void => {
        const window = hooks.window()
        if (hooks.busy() || !window) return void setTimeout(attempt, ASK_AGAIN_MS)
        void dialog
          .showMessageBox(window, { type: 'info', message: text.message, detail: text.detail, buttons: [text.yes, text.no], defaultId: 0, cancelId: 1 })
          .then((answer) => resolve(answer.response === 0))
      }
      attempt()
    })

  autoUpdater.on('update-available', (info) => {
    void canInstallItself().then(async (able) => {
      if (able) return void autoUpdater.downloadUpdate().catch((error) => console.error('Could not download the update:', error))
      console.log('Update %s is available; this copy cannot install it by itself.', info.version)
      if (await ask(`available ${info.version}`, TEXT.available(info.version, app.getVersion()))) void shell.openExternal(DOWNLOAD_PAGE)
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    console.log('Update %s has been downloaded.', info.version)
    void ask(`ready ${info.version}`, TEXT.ready(info.version)).then((restart) => {
      if (restart) autoUpdater.quitAndInstall()
    })
  })

  // No network, or no release yet: say so in the log and try again later.
  autoUpdater.on('error', (error) => console.error('Could not check for updates:', error.message))

  const check = (): void => void autoUpdater.checkForUpdates().catch(() => undefined)
  setTimeout(check, FIRST_CHECK_MS)
  setInterval(check, CHECK_EVERY_MS)
}
