import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ffmpeg is another program; here a stand-in "renders" by writing the file it was asked for.
const spawn = vi.fn()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))

/** Where the app expects the song processor's ffmpeg, for a home folder at `home`. */
function ffmpegUnder(home: string): string {
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches', 'Utabako', 'bin', 'ffmpeg')
  if (process.platform === 'win32') return path.join(home, 'AppData', 'Local', 'Utabako', 'bin', 'ffmpeg.exe')
  return path.join(home, '.cache', 'utabako', 'bin', 'ffmpeg')
}

describe('KeyShifter', () => {
  let home: string
  let song: string
  const KEYS = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'XDG_CACHE_HOME'] as const
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))
  const files = { instrumental: 'instrumental.m4a', vocals: 'vocals.m4a' }

  beforeEach(() => {
    vi.resetModules()
    spawn.mockReset()
    // A pretend home folder, so the test neither finds nor touches a real ffmpeg.
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'song-star-keys-'))
    process.env.HOME = home
    process.env.USERPROFILE = home
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    process.env.XDG_CACHE_HOME = path.join(home, '.cache')
    song = path.join(home, 'song')
    fs.mkdirSync(song)
    fs.writeFileSync(path.join(song, 'instrumental.m4a'), 'backing')
    fs.writeFileSync(path.join(song, 'vocals.m4a'), 'guide')
  })
  afterEach(() => {
    // Put back one by one: replacing `process.env` itself would cut it off from the real environment.
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    fs.rmSync(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  /** Pretend ffmpeg is installed where the app looks, and finish each render as soon as it starts. */
  function installFfmpeg(exitCode = 0): string {
    const ffmpeg = ffmpegUnder(home)
    fs.mkdirSync(path.dirname(ffmpeg), { recursive: true })
    fs.writeFileSync(ffmpeg, '')
    spawn.mockImplementation((_program: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), { stderr: new PassThrough(), pid: 4242, kill: vi.fn() })
      setImmediate(() => {
        if (exitCode === 0) fs.writeFileSync(args.at(-1) as string, 'rendered')
        else child.stderr.write('Invalid data found when processing input')
        setImmediate(() => child.emit('close', exitCode))
      })
      return child
    })
    return ffmpeg
  }

  it('names the file for each key', async () => {
    const { keyedName } = await import('./keyshift')
    expect(keyedName('instrumental', 2)).toBe('instrumental.key+2.m4a')
    expect(keyedName('vocals', -3)).toBe('vocals.key-3.m4a')
  })

  it('has nothing to do for the original key', async () => {
    const { KeyShifter } = await import('./keyshift')
    const fallback = vi.fn(async () => undefined)
    await new KeyShifter(fallback, 6).ensure(song, files, 0)
    expect(fallback).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it('asks the song processor when ffmpeg has not been set up yet', async () => {
    const { KeyShifter } = await import('./keyshift')
    const fallback = vi.fn(async () => undefined)
    await new KeyShifter(fallback, 6).ensure(song, files, -2)
    expect(fallback).toHaveBeenCalledExactlyOnceWith(song, -2)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('renders a key once, however many times it is asked for at the same moment', async () => {
    const { KeyShifter } = await import('./keyshift')
    let finish!: () => void
    const fallback = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const shifter = new KeyShifter(fallback, 6)
    const both = Promise.all([shifter.ensure(song, files, 3), shifter.ensure(song, files, 3)])
    await new Promise((resolve) => setImmediate(resolve))
    finish()
    await both
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('reuses a key that has already been made', async () => {
    const { KeyShifter, keyedName } = await import('./keyshift')
    fs.writeFileSync(path.join(song, keyedName('instrumental', 1)), 'made earlier')
    fs.writeFileSync(path.join(song, keyedName('vocals', 1)), 'made earlier')
    const fallback = vi.fn(async () => undefined)
    await new KeyShifter(fallback, 6).ensure(song, files, 1)
    expect(fallback).not.toHaveBeenCalled()
  })

  it('renders the backing track and the guide vocal with ffmpeg, at the same speed', async () => {
    const ffmpeg = installFfmpeg()
    const { KeyShifter, keyedName } = await import('./keyshift')
    const fallback = vi.fn(async () => undefined)
    await new KeyShifter(fallback, 6).ensure(song, files, 2)

    expect(fallback).not.toHaveBeenCalled()
    expect(spawn).toHaveBeenCalledTimes(2)
    const [program, args] = spawn.mock.calls[0] as [string, string[]]
    expect(program).toBe(ffmpeg)
    // Two semitones up: replayed faster by 2^(2/12), then slowed back by the same amount.
    expect(args[args.indexOf('-af') + 1]).toBe('asetrate=49500.576,aresample=44100,atempo=0.890899')
    expect(fs.readFileSync(path.join(song, keyedName('instrumental', 2)), 'utf8')).toBe('rendered')
    expect(fs.readFileSync(path.join(song, keyedName('vocals', 2)), 'utf8')).toBe('rendered')
    expect(fs.readdirSync(song).filter((name) => name.includes('partial'))).toEqual([])
  })

  it('leaves no half-made file behind when a render fails', async () => {
    installFfmpeg(1)
    const { KeyShifter } = await import('./keyshift')
    await expect(new KeyShifter(async () => undefined, 6).ensure(song, files, 2)).rejects.toThrow(/Could not change the key.*Invalid data/)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fs.readdirSync(song).sort()).toEqual(['instrumental.m4a', 'vocals.m4a'])
  })

  it('gets the neighbouring keys ready quietly, and never beyond the limit', async () => {
    installFfmpeg()
    const quiet = vi.spyOn(os, 'setPriority').mockImplementation(() => undefined)
    const { KeyShifter, keyedName } = await import('./keyshift')
    const shifter = new KeyShifter(async () => undefined, 6)

    shifter.warm(song, files, 6) // 7 would be past the limit: only 5 is made
    shifter.warm(song, files, 1) // 0 is the original: only 2 is made
    await vi.waitFor(() => expect(fs.existsSync(path.join(song, keyedName('vocals', 2)))).toBe(true))
    const made = fs.readdirSync(song).filter((name) => name.startsWith('instrumental.key')).sort()
    expect(made).toEqual(['instrumental.key+2.m4a', 'instrumental.key+5.m4a'])
    // Renders nobody is waiting for step aside for the singing.
    expect(quiet).toHaveBeenCalledWith(4242, 10)
  })
  it('names the file for music slowed down for practice', async () => {
    const { keyedName, renderFilter } = await import('./keyshift')
    expect(keyedName('instrumental', 0, 75)).toBe('instrumental.t75.m4a')
    expect(keyedName('vocals', -2, 50)).toBe('vocals.key-2.t50.m4a')
    expect(keyedName('vocals', -2, 100)).toBe('vocals.key-2.m4a')
    // Slowing stretches time only; with a key change, it comes after it.
    expect(renderFilter(0, 75)).toBe('atempo=0.750000')
    expect(renderFilter(2, 50)).toMatch(/^asetrate=[\d.]+,aresample=44100,atempo=[\d.]+,atempo=0\.500000$/)
  })

  it('knows its own file names from anything else', async () => {
    const { isKeyedName, keyedName } = await import('./keyshift')
    expect(isKeyedName(keyedName('instrumental', 3))).toBe(true)
    expect(isKeyedName(keyedName('vocals', 0, 75))).toBe(true)
    expect(isKeyedName(keyedName('vocals', -6, 50))).toBe(true)
    expect(isKeyedName('instrumental.m4a')).toBe(false) // a song's own file is known by its manifest, not by this
    expect(isKeyedName('../instrumental.t75.m4a')).toBe(false)
    expect(isKeyedName('lyrics.t75.m4a')).toBe(false)
  })

  it('slows the music with ffmpeg, in the original key too', async () => {
    const { KeyShifter, keyedName } = await import('./keyshift')
    installFfmpeg()
    await new KeyShifter(async () => undefined, 6).ensure(song, files, 0, false, 75)
    expect(fs.existsSync(path.join(song, keyedName('instrumental', 0, 75)))).toBe(true)
    expect(fs.existsSync(path.join(song, keyedName('vocals', 0, 75)))).toBe(true)
    expect(spawn.mock.calls.every((call) => (call[1] as string[]).includes('atempo=0.750000'))).toBe(true)
  })

  it('says so when the music cannot be slowed yet', async () => {
    const { KeyShifter } = await import('./keyshift')
    const fallback = vi.fn(async () => undefined)
    await expect(new KeyShifter(fallback, 6).ensure(song, files, 0, false, 75)).rejects.toThrow(/slowed/)
    expect(fallback).not.toHaveBeenCalled()
  })
})
