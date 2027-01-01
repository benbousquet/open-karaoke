import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Installing an update by hand is the riskiest thing the app does to its own
// files. The download itself and the swap are tried for real against a
// release (see the README); these cover the decisions around them.
const electron = vi.hoisted(() => ({
  app: { getPath: vi.fn((name: string) => (name === 'exe' ? '/Applications/Open Karaoke.app/Contents/MacOS/Open Karaoke' : '/tmp')) },
  net: { fetch: vi.fn() },
}))
const spawn = vi.hoisted(() => vi.fn(() => ({ unref: vi.fn() })))
vi.mock('electron', () => electron)
vi.mock('node:child_process', () => ({ spawn, execFile: vi.fn() }))

import { canReplace, download, install, pickZip, runningBundle } from './macUpdate'

const sha512 = (text: string): string => createHash('sha512').update(text).digest('base64')

describe('updating an unsigned Mac app', () => {
  let folder: string
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'song-star-macupdate-'))
    electron.net.fetch.mockReset()
    spawn.mockClear()
  })
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

  describe('which copy is running', () => {
    it('finds the app from the program inside it', () => {
      expect(runningBundle('/Applications/Open Karaoke.app/Contents/MacOS/Open Karaoke')).toBe(path.resolve('/Applications/Open Karaoke.app'))
    })

    it('knows when it is not running from an app at all', () => {
      expect(runningBundle('/usr/local/bin/electron')).toBeNull()
    })
  })

  describe('whether the app can be replaced where it stands', () => {
    it('can, in a folder it is allowed to change', () => {
      const bundle = path.join(folder, 'Open Karaoke.app')
      fs.mkdirSync(bundle)
      expect(canReplace(bundle)).toBe(true)
    })

    it('cannot when it was opened straight from the Downloads folder', () => {
      // macOS then runs a hidden, read-only copy somewhere else.
      expect(canReplace('/private/var/folders/xy/T/AppTranslocation/1234-ABCD/d/Open Karaoke.app')).toBe(false)
    })

    it('cannot when it was opened from the disk image', () => {
      expect(canReplace('/Volumes/Open Karaoke 1.0.0/Open Karaoke.app')).toBe(false)
    })

    it('cannot when the app is not there, or there is no app', () => {
      expect(canReplace(path.join(folder, 'Missing.app'))).toBe(false)
      expect(canReplace(null)).toBe(false)
    })
  })

  describe('which file of the release to install', () => {
    const files = [
      { url: 'Open-Karaoke-1.1.0-mac-x64.zip', sha512: 'x' },
      { url: 'Open-Karaoke-1.1.0-mac-arm64.zip', sha512: 'a' },
      { url: 'Open-Karaoke-1.1.0-mac-x64.dmg', sha512: 'x' },
      { url: 'Open-Karaoke-1.1.0-mac-arm64.dmg', sha512: 'a' },
    ]

    it('takes the zip built for this Mac’s processor', () => {
      expect(pickZip(files, 'arm64')?.url).toBe('Open-Karaoke-1.1.0-mac-arm64.zip')
      expect(pickZip(files, 'x64')?.url).toBe('Open-Karaoke-1.1.0-mac-x64.zip')
    })

    it('finds nothing when the release has none for it', () => {
      expect(pickZip(files.slice(0, 1), 'arm64')).toBeUndefined()
    })

    it('ignores a name that is anything but a plain file name', () => {
      // The name becomes part of a path on disk and of the address downloaded from.
      expect(pickZip([{ url: '../../evil-mac-arm64.zip', sha512: 'a' }], 'arm64')).toBeUndefined()
      expect(pickZip([{ url: 'https://elsewhere.example/x-mac-arm64.zip', sha512: 'a' }], 'arm64')).toBeUndefined()
    })
  })

  describe('downloading', () => {
    const answerWith = (body: string, status = 200) => electron.net.fetch.mockResolvedValue(new Response(body, { status }))

    it('keeps a file that is exactly what the release describes, reporting progress', async () => {
      answerWith('the new version')
      const target = path.join(folder, 'update.zip')
      const progress: number[] = []
      await download('https://example.test/update.zip', target, { url: 'update.zip', sha512: sha512('the new version'), size: 15 }, (share) => progress.push(share))
      expect(fs.readFileSync(target, 'utf8')).toBe('the new version')
      expect(progress.at(-1)).toBe(1)
    })

    it('refuses, and deletes, a file that does not match', async () => {
      answerWith('something else entirely')
      const target = path.join(folder, 'update.zip')
      await expect(download('https://example.test/update.zip', target, { url: 'update.zip', sha512: sha512('the new version') }, () => undefined)).rejects.toThrow(/does not match/)
      expect(fs.existsSync(target)).toBe(false)
    })

    it('says so when the download cannot be started', async () => {
      answerWith('Not Found', 404)
      await expect(download('https://example.test/update.zip', path.join(folder, 'update.zip'), { url: 'update.zip', sha512: 'x' }, () => undefined)).rejects.toThrow(/could not be started \(404\)/)
    })
  })

  describe('swapping the new copy in', () => {
    const update = { bundle: '/Applications/Open Karaoke.app', staged: '/Applications/.Open Karaoke update/Open Karaoke.app', program: 'Open Karaoke' }
    type Call = [string, string[], { detached: boolean; stdio: string }]

    it('hands over to a script that outlives the app', () => {
      install(update, true)
      const [program, args, options] = spawn.mock.calls[0] as unknown as Call
      expect(program).toBe('/bin/sh')
      expect(options).toEqual({ detached: true, stdio: 'ignore' })
      // -c, the script, a name for it, then: this app's process, old copy, new copy, reopen, program name
      expect(args.slice(3, 8)).toEqual([String(process.pid), update.bundle, update.staged, '1', 'Open Karaoke'])
    })

    it('does not start the app again when installing on quit', () => {
      install(update, false)
      const [, args] = spawn.mock.calls[0] as unknown as Call
      expect(args[6]).toBe('0')
    })

    it('never writes a path into the script itself', () => {
      // Paths can hold spaces and quotes. They are passed as arguments, which the shell does not interpret.
      install({ bundle: `/Applications/Song's "Star".app`, staged: '/Applications/.x update/$(rm -rf ~).app', program: 'Open Karaoke' }, true)
      const [, args] = spawn.mock.calls[0] as unknown as Call
      const script = args[1]
      expect(script).not.toContain('Applications')
      expect(script).not.toContain('rm -rf ~')
      expect(script).toContain('mv "$previous" "$old"') // puts the old copy back if the new one cannot be moved in
    })
  })
})
