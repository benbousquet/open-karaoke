import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The updater talks to Electron, to GitHub and (on a Mac) to `codesign`.
// All three are stood in for here, so each situation can be set up exactly.
const electron = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.0.0', getPath: () => '/Applications/Song Star.app/Contents/MacOS/Song Star' },
  dialog: { showMessageBox: vi.fn() },
  shell: { openExternal: vi.fn() },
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
vi.mock('node:child_process', () => ({
  execFile: (_program: string, _args: string[], done: (error: Error | null, stdout: string, stderr: string) => void) =>
    done(codesign.fails ? new Error('codesign failed') : null, '', `Identifier=com.benbousquet.songstar\n${codesign.says}\n`),
}))

const FIRST_CHECK = 15_000
const SIX_HOURS = 6 * 60 * 60_000
const realPlatform = process.platform

describe('updates', () => {
  let window: object | null
  let busy: boolean

  async function start(platform: NodeJS.Platform) {
    Object.defineProperty(process, 'platform', { value: platform })
    const { startUpdates } = await import('./updater')
    startUpdates({ window: () => window as never, busy: () => busy })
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
    window = {}
    busy = false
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
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Song Star 1.1.0 is ready', buttons: ['Restart now', 'Later'] })
      expect(auto.quitAndInstall).toHaveBeenCalledTimes(1)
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
      process.env.APPIMAGE = '/home/someone/Song-Star.AppImage'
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

  describe('where it cannot (an unsigned Mac app, a Linux .deb)', () => {
    it('offers the download page on an unsigned Mac, and opens it on yes', async () => {
      const auto = await start('darwin')
      answer('yes')
      auto.emit('update-available', { version: '1.1.0' })
      await settle()
      expect(auto.downloadUpdate).not.toHaveBeenCalled() // macOS would refuse to install it
      expect(electron.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'Song Star 1.1.0 is available', buttons: ['Open download page', 'Later'] })
      expect(electron.dialog.showMessageBox.mock.calls[0][1].detail).toContain('You have 1.0.0')
      expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://github.com/benbousquet/song-star/releases/latest')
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
    window = {}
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
