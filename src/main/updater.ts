import { execFile } from 'node:child_process'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateCheck, UpdateStatus } from '@shared/types'
import { canReplace, install, prepare, runningBundle, type PreparedUpdate } from './macUpdate'

/**
 * Keeps an installed copy of the app up to date from its GitHub releases.
 *
 * Each release carries a small description of itself (`latest*.yml`, written
 * by the packager; which repository to ask is in electron-builder.js). The
 * app reads the newest one and compares versions.
 *
 * A newer version is downloaded in the background, with a line in the window
 * saying so (`notice`) but nothing to answer. When it is ready
 * the app asks once: "Restart now" installs it and comes straight back;
 * "Later" installs it the next time the app is quit. How the installing is
 * done depends on the system:
 *
 * - Windows, the Linux AppImage, and a Mac app signed with a Developer ID:
 *   by the updater these systems provide (`electron-updater`).
 * - A Mac app that is not signed: macOS's own updater refuses it, so the app
 *   swaps itself for the new copy (see macUpdate.ts).
 * - Where the app cannot replace itself at all (the Linux .deb, or a Mac copy
 *   run from a disk image or a folder it cannot write to), it says a new
 *   version exists and opens the download page instead.
 *
 * Nothing is ever shown while someone is singing or a song is being made.
 */

const DOWNLOAD_PAGE = 'https://github.com/benbousquet/open-karaoke/releases/latest'
const FIRST_CHECK_MS = 15_000
const CHECK_EVERY_MS = 6 * 60 * 60_000
const ASK_AGAIN_MS = 30_000

// TODO(i18n): these belong with the rest of the app's text once the main
// process can read the language the window is using.
const TEXT = {
  available: (next: string, current: string) => ({
    message: `Open Karaoke ${next} is available`,
    detail: `You have ${current}. The download page has the new version; install it over this one and your songs and scores stay where they are.`,
    yes: 'Open download page',
    no: 'Later',
  }),
  ready: (next: string) => ({
    message: `Open Karaoke ${next} is ready`,
    detail: 'Restart to finish updating. If you would rather not right now, it is installed the next time you quit.',
    yes: 'Restart now',
    no: 'Later',
  }),
}

export interface UpdateHooks {
  window: () => BrowserWindow | null
  /** True while a dialog would be in the way: a song is playing, or one is being processed. */
  busy: () => boolean
  /** Told when a download starts, as it goes, and when it is ready; null when there is nothing to say after all. */
  notice?: (status: UpdateStatus | null) => void
}

/** How this copy of the app can take a newer version. */
type Route = 'updater' | 'swap' | 'page'

function routeForThisCopy(): Promise<Route> {
  if (process.platform === 'win32') return Promise.resolve('updater')
  if (process.platform === 'linux') return Promise.resolve(process.env.APPIMAGE ? 'updater' : 'page')
  // macOS: `codesign` names the team that signed the app, or says there is none.
  return new Promise((resolve) => {
    execFile('/usr/bin/codesign', ['-dv', app.getPath('exe')], (error, _stdout, stderr) => {
      if (!error && /^TeamIdentifier=(?!not set)/m.test(stderr)) resolve('updater')
      else resolve(canReplace(runningBundle()) ? 'swap' : 'page')
    })
  })
}

/**
 * Look for a newer version now, because someone pressed the button in Settings.
 * A newer one is then handled exactly as if the timed check had found it.
 */
export async function checkNow(): Promise<UpdateCheck> {
  const current = app.getVersion()
  if (!app.isPackaged) return { state: 'unpackaged', current }
  try {
    const found = await autoUpdater.checkForUpdates()
    if (found?.isUpdateAvailable) return { state: 'available', current, version: found.updateInfo.version }
    return { state: 'latest', current }
  } catch {
    return { state: 'failed', current }
  }
}

export function startUpdates(hooks: UpdateHooks): void {
  // Run from source there is nothing to update: `git pull` does that.
  if (!app.isPackaged) return

  autoUpdater.autoDownload = false // decided per system below
  autoUpdater.autoInstallOnAppQuit = true
  const offered = new Set<string>() // what has already been asked about since the app started
  const fetching = new Set<string>() // versions being downloaded, or already downloaded
  let coming: string | null = null // the version the system's updater is downloading now
  const notice = (status: UpdateStatus | null): void => hooks.notice?.(status)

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

  const offerDownloadPage = async (version: string): Promise<void> => {
    console.log('Update %s is available; this copy cannot install it by itself.', version)
    if (await ask(`available ${version}`, TEXT.available(version, app.getVersion()))) void shell.openExternal(DOWNLOAD_PAGE)
  }

  /** An unsigned Mac copy: fetch the new version, then swap it in on request or on quit. */
  const swapOnMac = async (version: string, files: Array<{ url: string; sha512: string; size?: number }>): Promise<void> => {
    if (fetching.has(version)) return
    fetching.add(version)
    let update: PreparedUpdate
    try {
      // The download shows as a bar on the app's Dock icon, and as a line in the window.
      notice({ version, state: 'downloading', share: 0 })
      update = await prepare(version, files, (share) => {
        hooks.window()?.setProgressBar(share)
        notice({ version, state: 'downloading', share })
      })
    } catch (error) {
      fetching.delete(version)
      notice(null)
      console.error('Could not get the update ready:', error instanceof Error ? error.message : error)
      return offerDownloadPage(version)
    } finally {
      hooks.window()?.setProgressBar(-1)
    }
    console.log('Update %s has been downloaded.', version)
    notice({ version, state: 'ready', share: 1 })
    if (await ask(`ready ${version}`, TEXT.ready(version))) {
      install(update, true)
      app.quit()
    } else app.once('will-quit', () => install(update, false))
  }

  autoUpdater.on('update-available', (info) => {
    void routeForThisCopy().then((route) => {
      if (route === 'updater') {
        coming = info.version
        notice({ version: info.version, state: 'downloading', share: null })
        return void autoUpdater.downloadUpdate().catch((error) => {
          coming = null
          notice(null)
          console.error('Could not download the update:', error)
        })
      }
      if (route === 'swap') return void swapOnMac(info.version, info.files)
      return void offerDownloadPage(info.version)
    })
  })

  autoUpdater.on('download-progress', (progress: { percent: number }) => {
    if (coming) notice({ version: coming, state: 'downloading', share: Math.min(Math.max(progress.percent / 100, 0), 1) })
  })

  autoUpdater.on('update-downloaded', (info) => {
    console.log('Update %s has been downloaded.', info.version)
    coming = null
    notice({ version: info.version, state: 'ready', share: 1 })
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
