import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The updater talks to Electron, to GitHub and (on a Mac) to `codesign`.
// All three are stood in for here, so each situation can be set up exactly.
const electron = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: () => '1.0.0',
    getPath: () => '/Applications/Open Karaoke.app/Contents/MacOS/Open Karaoke',
    quit: vi.fn(),
    once: vi.fn(),
  },
  dialog: { showMessageBox: vi.fn() },
  shell: { openExternal: vi.fn() },
}))
// The part that downloads and swaps an unsigned Mac app has its own tests (macUpdate.test.ts).
const mac = vi.hoisted(() => ({
  replaceable: false,
  prepared: { bundle: '/Applications/Open Karaoke.app', staged: '/Applications/.Open Karaoke update/Open Karaoke.app', program: 'Open Karaoke' },
  prepare: vi.fn(),
  install: vi.fn(),
}))
type FakeUpdater = EventEmitter & {
  checkForUpdates: ReturnType<typeof vi.fn>
  downloadUpdate: ReturnType<typeof vi.fn>
  quitAndInstall: ReturnType<typeof vi.fn>
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
}
const updater = vi.hoisted(() => ({ autoUpdater: null as unknown as FakeUpdater }))
const codesign = vi.hoisted(() => ({ says: 'TeamIdentifier=not set', fails: false }))

vi.mock('electron', () => electron)
vi.mock('electron-updater', () => updater)
vi.mock('./macUpdate', () => ({
  runningBundle: () => mac.prepared.bundle,
  canReplace: () => mac.replaceable,
  prepare: (...args: unknown[]) => mac.prepare(...args),
  install: (...args: unknown[]) => mac.install(...args),
}))
vi.mock('node:child_process', () => ({
  execFile: (_program: string, _args: string[], done: (error: Error | null, stdout: string, stderr: string) => void) =>
    done(codesign.fails ? new Error('codesign failed') : null, '', `Identifier=com.benbousquet.songstar\n${codesign.says}\n`),
}))

const FIRST_CHECK = 15_000
const SIX_HOURS = 6 * 60 * 60_000
const realPlatform = process.platform

describe('updates', () => {
  let window: { setProgressBar: ReturnType<typeof vi.fn> } | null
  let busy: boolean
  /** What the window's side rail was told, in order. */
  let notices: unknown[]

  async function start(platform: NodeJS.Platform) {
    Object.defineProperty(process, 'platform', { value: platform })
    const { startUpdates } = await import('./updater')
    startUpdates({ window: () => window as never, busy: () => busy, notice: (status) => notices.push(status) })
    return updater.autoUpdater
  }
  /** Let promises and zero-length timers run, without moving on to the next scheduled check. */
  const settle = () => vi.advanceTimersByTimeAsync(1)
  const answer = (button: 'yes' | 'later') => electron.dialog.showMessageBox.mockResolvedValue({ response: button === 'yes' ? 0 : 1 })

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    window = { setProgressBar: vi.fn() }
    busy = false
    notices = []
    electron.app.quit.mockReset()
    electron.app.once.mockReset()
    mac.replaceable = false
    mac.prepare.mockReset().mockResolvedValue(mac.prepared)
    mac.install.mockReset()
    electron.app.isPackaged = true
    electron.dialog.showMessageBox.mockReset()
    electron.shell.openExternal.mockReset()
    codesign.says = 'TeamIdentifier=not set'
    codesign.fails = false
    delete process.env.APPIMAGE
    updater.autoUpdater = Object.assign(new EventEmitter(), {
      checkForUpdates: vi.fn(async () => null),
      downloadUpdate: vi.fn(async () => []),
      quitAndInstall: vi.fn(),
      autoDownload: true,
      autoInstallOnAppQuit: false,
    })
    answer('later')
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('does nothing when the app is run from source', async () => {
    electron.app.isPackaged = false
    const auto = await start('darwin')
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    expect(auto.checkForUpdates).not.toHaveBeenCalled()
    expect(auto.listenerCount('update-available')).toBe(0)
  })

  it('looks shortly after starting, then every six hours', async () => {
    const auto = await start('win32')
    expect(auto.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK)
    expect(auto.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(auto.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('never downloads without deciding to, but installs a downloaded update on quit', async () => {
    const auto = await start('win32')
    expect(auto.autoDownload).toBe(false)
    expect(auto.autoInstallOnAppQuit).toBe(true)
  })

  it('stays quiet when the check fails, and when there is no connection', async () => {
    const auto = await start('win32')
    auto.checkForUpdates.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
    await vi.advanceTimersByTimeAsync(FIRST_CHECK)
    auto.emit('error', new Error('No published versions on GitHub'))
    await settle()
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
  })

  describe('where the app can replace itself (Windows, the Linux AppImage, a signed Mac app)', () => {
    it('downloads quietly on Windows, then offers to restart', async () => {
      const auto = await start('win32')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).toHaveBeenCalledTimes(1)
      expect(electron.dialog.showMessageBox).not.toHaveBeenCalled() // nothing to say until it is ready

      answer('yes')
      auto.emit('update-downloaded', { version: '1.1.0' })
      await settle()
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Open Karaoke 1.1.0 is ready', buttons: ['Restart now', 'Later'] })
      expect(auto.quitAndInstall).toHaveBeenCalledTimes(1)
    })

    it('says in the window that it is downloading, how far along it is, and when it is ready', async () => {
      const auto = await start('win32')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      auto.emit('download-progress', { percent: 42 })
      auto.emit('update-downloaded', { version: '1.1.0' })
      await settle()
      expect(notices).toEqual([
        { version: '1.1.0', state: 'downloading', share: null },
        { version: '1.1.0', state: 'downloading', share: 0.42 },
        { version: '1.1.0', state: 'ready', share: 1 },
      ])
    })

    it('takes the notice away again when the download fails', async () => {
      const auto = await start('win32')
      auto.downloadUpdate.mockRejectedValue(new Error('connection lost'))
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(notices).toEqual([{ version: '1.1.0', state: 'downloading', share: null }, null])
      // Progress that trickles in afterwards belongs to nothing.
      auto.emit('download-progress', { percent: 80 })
      expect(notices.length).toBe(2)
    })

    it('does not restart when the answer is Later', async () => {
      const auto = await start('win32')
      answer('later')
      auto.emit('update-downloaded', { version: '1.1.0' })
      await settle()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
      expect(auto.quitAndInstall).not.toHaveBeenCalled()
    })

    it('downloads when run as a Linux AppImage', async () => {
      process.env.APPIMAGE = '/home/someone/Open Karaoke.AppImage'
      const auto = await start('linux')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('downloads on a Mac once the app is signed with a Developer ID', async () => {
      codesign.says = 'TeamIdentifier=A1B2C3D4E5'
      const auto = await start('darwin')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).toHaveBeenCalledTimes(1)
      expect(electron.shell.openExternal).not.toHaveBeenCalled()
    })
  })

  describe('an unsigned Mac app, which macOS will not update but which can replace itself', () => {
    const files = [{ url: 'Open-Karaoke-1.1.0-mac-arm64.zip', sha512: 'abc', size: 100 }]
    beforeEach(() => (mac.replaceable = true))

    it('downloads quietly, then one click installs it and comes back', async () => {
      const auto = await start('darwin')
      answer('yes')
      auto.emit('update-available', { version: '1.1.0', files })
      await settle()

      expect(auto.downloadUpdate).not.toHaveBeenCalled() // macOS's own updater would refuse it
      expect(mac.prepare).toHaveBeenCalledExactlyOnceWith('1.1.0', files, expect.any(Function))
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Open Karaoke 1.1.0 is ready', buttons: ['Restart now', 'Later'] })
      expect(mac.install).toHaveBeenCalledExactlyOnceWith(mac.prepared, true)
      expect(electron.app.quit).toHaveBeenCalledTimes(1)
      expect(electron.shell.openExternal).not.toHaveBeenCalled()
    })

    it('says nothing until the download is ready', async () => {
      let ready!: (update: typeof mac.prepared) => void
      mac.prepare.mockReturnValue(new Promise((resolve) => (ready = resolve)))
      const auto = await start('darwin')
      auto.emit('update-available', { version: '1.1.0', files })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
      ready(mac.prepared)
      await settle()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    })

    it('on Later, installs when the app is quit, without starting it again', async () => {
      const auto = await start('darwin')
      answer('later')
      auto.emit('update-available', { version: '1.1.0', files })
      await settle()
      expect(mac.install).not.toHaveBeenCalled()
      expect(electron.app.quit).not.toHaveBeenCalled()

      const [event, whenQuitting] = electron.app.once.mock.calls[0] as [string, () => void]
      expect(event).toBe('will-quit')
      whenQuitting()
      expect(mac.install).toHaveBeenCalledExactlyOnceWith(mac.prepared, false)
    })

    it('shows the download on the Dock icon, and clears it afterwards', async () => {
      mac.prepare.mockImplementation(async (_version: string, _files: unknown, onProgress: (share: number) => void) => {
        onProgress(0.5)
        return mac.prepared
      })
      const auto = await start('darwin')
      auto.emit('update-available', { version: '1.1.0', files })
      await settle()
      expect(window?.setProgressBar.mock.calls.map(([share]) => share)).toEqual([0.5, -1])
    })

    it('says in the window that it is downloading, how far along it is, and when it is ready', async () => {
      mac.prepare.mockImplementation(async (_version: string, _files: unknown, onProgress: (share: number) => void) => {
        onProgress(0.5)
        return mac.prepared
      })
      const auto = await start('darwin')
      auto.emit('update-available', { version: '1.1.0', files })
      await settle()
      expect(notices).toEqual([
        { version: '1.1.0', state: 'downloading', share: 0 },
        { version: '1.1.0', state: 'downloading', share: 0.5 },
        { version: '1.1.0', state: 'ready', share: 1 },
      ])
    })

    it('downloads a version once, however many times it is found', async () => {
      const auto = await start('darwin')
      for (let check = 0; check < 3; check++) {
        auto.emit('update-available', { version: '1.1.0', files })
        await settle()
      }
      expect(mac.prepare).toHaveBeenCalledTimes(1)
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    })

    it('falls back to the download page when the update cannot be got ready', async () => {
      mac.prepare.mockRejectedValue(new Error('The download does not match what the release says it should be.'))
      const auto = await start('darwin')
      answer('yes')
      auto.emit('update-available', { version: '1.1.0', files })
      await settle()
      expect(mac.install).not.toHaveBeenCalled()
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Open Karaoke 1.1.0 is available', buttons: ['Open download page', 'Later'] })
      expect(electron.shell.openExternal).toHaveBeenCalledTimes(1)
      expect(notices.at(-1)).toBeNull() // no longer downloading
    })
  })

  describe('where it cannot replace itself (a Mac copy run from a disk image, a Linux .deb)', () => {
    it('offers the download page on such a Mac, and opens it on yes', async () => {
      const auto = await start('darwin')
      answer('yes')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).not.toHaveBeenCalled() // macOS would refuse to install it
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Open Karaoke 1.1.0 is available', buttons: ['Open download page', 'Later'] })
      expect(electron.dialog.showMessageBox.mock.calls[0][1].detail).toContain('You have 1.0.0')
      expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://github.com/benbousquet/open-karaoke/releases/latest')
    })

    it('opens nothing when the answer is Later', async () => {
      const auto = await start('darwin')
      answer('later')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
      expect(electron.shell.openExternal).not.toHaveBeenCalled()
    })

    it('treats a Mac app whose signature cannot be read as unsigned', async () => {
      codesign.fails = true
      const auto = await start('darwin')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).not.toHaveBeenCalled()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    })

    it('offers the download page for a Linux .deb', async () => {
      const auto = await start('linux')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).not.toHaveBeenCalled()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    })
  })

  describe('looking when asked to (the button in Settings)', () => {
    const ask = async () => (await import('./updater')).checkNow()

    it('says this is the latest version when there is nothing newer', async () => {
      const auto = await start('win32')
      auto.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } })
      expect(await ask()).toEqual({ state: 'latest', current: '1.0.0' })
    })

    it('says which version is out when there is one', async () => {
      const auto = await start('win32')
      auto.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '1.1.0' } })
      expect(await ask()).toEqual({ state: 'available', current: '1.0.0', version: '1.1.0' })
    })

    it('says so when it could not look', async () => {
      const auto = await start('win32')
      auto.checkForUpdates.mockRejectedValue(new Error('offline'))
      expect(await ask()).toEqual({ state: 'failed', current: '1.0.0' })
    })

    it('does not look at all in a copy run from source', async () => {
      electron.app.isPackaged = false
      const auto = await start('darwin')
      expect(await ask()).toEqual({ state: 'unpackaged', current: '1.0.0' })
      expect(auto.checkForUpdates).not.toHaveBeenCalled()
    })
  })

  it('never interrupts a song: it waits, and asks once the singing is over', async () => {
    const auto = await start('darwin')
    busy = true
    auto.emit('update-available', { version: '1.1.0' })
    await vi.advanceTimersByTimeAsync(5 * 60_000) // a whole song goes by
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()

    busy = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('waits for a window to ask in', async () => {
    const auto = await start('darwin')
    window = null // on a Mac the app can be running with its window closed
    auto.emit('update-available', { version: '1.1.0' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
    window = { setProgressBar: vi.fn() }
    await vi.advanceTimersByTimeAsync(30_000)
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('asks about each version once, however many times it is found', async () => {
    const auto = await start('darwin')
    for (let check = 0; check < 3; check++) {
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
    }
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)

    auto.emit('update-available', { version: '1.2.0' })
    await settle()
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })
})
