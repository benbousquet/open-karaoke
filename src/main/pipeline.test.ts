import { EventEmitter } from 'node:events'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PipelineEvent, SongManifest } from '@shared/types'

// The song processor is another program. These tests stand in for it, so they
// run anywhere, whether or not `uv` and Python are installed.
const spawn = vi.fn()
const existsSync = vi.fn<(file: string) => boolean>()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))
vi.mock('node:fs', () => ({ existsSync: (file: string) => existsSync(file) }))

/** `uv` as it is named on the system the tests are running on. */
const UV = process.platform === 'win32' ? 'uv.exe' : 'uv'
const isUv = (file: string): boolean => path.basename(file) === UV

/** A pretend running program: write to `stdout`/`stderr`, then `exit(code)`. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  const exit = async (code: number): Promise<void> => {
    child.stdout.end()
    child.stderr.end()
    await new Promise((resolve) => setImmediate(resolve)) // let the last lines be read
    child.emit('close', code)
  }
  return { child, exit }
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('Pipeline', () => {
  beforeEach(() => {
    vi.resetModules()
    spawn.mockReset()
    existsSync.mockReset()
    delete process.env.UV_PROJECT_ENVIRONMENT
    delete process.env.UTABAKO_NODE
    delete process.env.ELECTRON_RUN_AS_NODE
  })

  it('says how to get uv when it is not installed', async () => {
    existsSync.mockReturnValue(false)
    const { Pipeline } = await import('./pipeline')
    expect(() => new Pipeline('/app/pipeline').run(['info'], () => undefined)).toThrow(/Could not find `uv`.*docs\.astral\.sh/)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('runs the processor with uv, from the folder it was given', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline').run(['search', '--query', 'star'], () => undefined)

    const [program, args, options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    expect(path.basename(program)).toBe(UV)
    expect(args).toEqual(['run', '--project', '/app/pipeline', 'python', '-W', 'ignore', '-m', 'utabako_pipeline', 'search', '--query', 'star'])
    // Run from source, the libraries live in the project's own .venv: nothing to say about where.
    expect(options.env.UV_PROJECT_ENVIRONMENT).toBeUndefined()
  })

  it('keeps an installed copy from writing inside itself', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/Applications/Open Karaoke.app/Contents/Resources/pipeline', '/settings/pipeline-env').run(['info'], () => undefined)

    const [, args, options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    // The libraries go in a folder the app owns, and the lock file that ships with the app is left alone.
    expect(options.env.UV_PROJECT_ENVIRONMENT).toBe('/settings/pipeline-env')
    expect(args.slice(0, 4)).toEqual(['run', '--project', '/Applications/Open Karaoke.app/Contents/Resources/pipeline', '--frozen'])
  })

  it('adds the usual tool folders to the search, since a desktop app gets a bare PATH', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline').run(['info'], () => undefined)
    const [, , options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    expect(options.env.PATH.split(path.delimiter).some((folder) => /[\\/]\.local[\\/]bin$/.test(folder))).toBe(true)
  })

  it('uses the uv that came with the app before any other', async () => {
    const own = path.join('/Applications/Open Karaoke.app/Contents/Resources/bin', UV)
    existsSync.mockImplementation(isUv) // the app's own, and one on the system too
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline', '/settings/pipeline-env', { uv: own }).run(['info'], () => undefined)
    expect(spawn.mock.calls[0][0]).toBe(own)
    expect(existsSync.mock.calls.map(([file]) => file)).toEqual([own]) // found at once: the system was not searched
  })

  it('falls back to a uv on the system when its own copy is gone', async () => {
    const own = path.join('/Applications/Open Karaoke.app/Contents/Resources/bin', UV)
    existsSync.mockImplementation((file) => isUv(file) && file !== own)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline', undefined, { uv: own }).run(['info'], () => undefined)
    const program = spawn.mock.calls[0][0] as string
    expect(path.basename(program)).toBe(UV)
    expect(program).not.toBe(own)
  })

  it('lends the downloader its own JavaScript engine', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline', undefined, { node: '/Applications/Open Karaoke.app/Contents/MacOS/Open Karaoke' }).run(['info'], () => undefined)
    const [, , options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    expect(options.env.UTABAKO_NODE).toBe('/Applications/Open Karaoke.app/Contents/MacOS/Open Karaoke')
    // Without this the program named above would open a second copy of the app instead of acting as Node.
    expect(options.env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('names no JavaScript engine when it has none to lend', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline').run(['info'], () => undefined)
    const [, , options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    expect(options.env.UTABAKO_NODE).toBeUndefined()
    expect(options.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('looks for uv.exe on Windows', async () => {
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      existsSync.mockReturnValue(false)
      const { Pipeline } = await import('./pipeline')
      expect(() => new Pipeline('C:/app/pipeline').run(['info'], () => undefined)).toThrow(/uv/)
      const asked = existsSync.mock.calls.map(([file]) => path.basename(file))
      expect(asked.length).toBeGreaterThan(0)
      expect(asked.every((name) => name === 'uv.exe')).toBe(true)
    } finally {
      Object.defineProperty(process, 'platform', { value: real })
    }
  })

  it('adds what it is asked to the processor’s environment', async () => {
    existsSync.mockImplementation(isUv)
    spawn.mockReturnValue(fakeChild().child)
    const { Pipeline } = await import('./pipeline')
    new Pipeline('/app/pipeline').run(['process'], () => undefined, { UTABAKO_HOLD_FILE: '/data/processing-hold' })
    const [, , options] = spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }]
    expect(options.env.UTABAKO_HOLD_FILE).toBe('/data/processing-hold')
    expect(options.env.PATH).toBeTruthy()
  })

  it('hands over what the processor reports and ignores everything else it prints', async () => {
    existsSync.mockImplementation(isUv)
    const { child, exit } = fakeChild()
    spawn.mockReturnValue(child)
    const { Pipeline } = await import('./pipeline')
    const seen: PipelineEvent[] = []
    const { done } = new Pipeline('/app/pipeline').run(['process'], (event) => seen.push(event))

    child.stdout.write('Downloading model…\n')
    child.stdout.write('{"type":"progress","pct":40,"stage":"separate"}\n')
    child.stdout.write('{not json at all\n')
    await exit(0)
    await expect(done).resolves.toBeUndefined()
    expect(seen).toEqual([{ type: 'progress', pct: 40, stage: 'separate' }])
  })

  it('fails with the reason the processor gave', async () => {
    existsSync.mockImplementation(isUv)
    const { child, exit } = fakeChild()
    spawn.mockReturnValue(child)
    const { Pipeline } = await import('./pipeline')
    const { done } = new Pipeline('/app/pipeline').run(['process'], () => undefined)
    child.stdout.write('{"type":"error","message":"That video is private."}\n')
    await exit(1)
    await expect(done).rejects.toThrow('That video is private.')
  })

  it('fails with the last thing printed when the processor gave no reason', async () => {
    existsSync.mockImplementation(isUv)
    const { child, exit } = fakeChild()
    spawn.mockReturnValue(child)
    const { Pipeline } = await import('./pipeline')
    const { done } = new Pipeline('/app/pipeline').run(['process'], () => undefined)
    child.stderr.write('Traceback (most recent call last):\nMemoryError: out of memory\n')
    await exit(137)
    await expect(done).rejects.toThrow(/code 137.*MemoryError: out of memory/)
  })
})

describe('ownTools', () => {
  const versions = process.versions as { electron?: string }
  const proc = process as { helperExecPath?: string }
  afterEach(() => {
    delete versions.electron
    delete proc.helperExecPath
  })

  it('names the uv in the folder it is given', async () => {
    const { ownTools } = await import('./pipeline')
    expect(ownTools(path.join('/app', 'bin')).uv).toBe(path.join('/app', 'bin', UV))
    expect(ownTools().uv).toBeUndefined() // run from source: the system's uv is used
  })

  it('lends Electron as the JavaScript engine, and the Dock-less helper where there is one', async () => {
    const { ownTools } = await import('./pipeline')
    expect(ownTools().node).toBeUndefined() // not running in Electron: nothing to lend
    versions.electron = '45.0.0'
    expect(ownTools().node).toBe(process.execPath)
    proc.helperExecPath = '/Applications/Open Karaoke.app/Contents/Frameworks/Open Karaoke Helper.app/Contents/MacOS/Open Karaoke Helper'
    expect(ownTools().node).toBe(proc.helperExecPath)
  })
})

describe('JobRunner', () => {
  const manifest = { id: 'abc', title: 'A song' } as SongManifest
  afterEach(() => vi.restoreAllMocks())

  /** A stand-in song processor whose runs are finished by hand. */
  async function setup() {
    vi.resetModules()
    const { JobRunner } = await import('./pipeline')
    type Run = { args: string[]; emit: (event: PipelineEvent) => void; finish: () => void; fail: (reason: string) => void; child: { kill: ReturnType<typeof vi.fn> } }
    const runs: Run[] = []
    let refuse: Error | null = null
    const pipeline = {
      run(args: string[], onEvent: (event: PipelineEvent) => void) {
        if (refuse) throw refuse
        let finish!: () => void
        let fail!: (reason: string) => void
        const done = new Promise<void>((resolve, reject) => {
          finish = resolve
          fail = (reason) => reject(new Error(reason))
        })
        const child = { kill: vi.fn() }
        runs.push({ args, emit: onEvent, finish, fail, child })
        return { done, child }
      },
    }
    const changes = vi.fn()
    const added: Array<[SongManifest, string]> = []
    const runner = new JobRunner(pipeline as never, '/music/Utabako', changes, async (song, file) => void added.push([song, file]))
    const job = (songId: string) => ({ songId, title: songId, thumbnail: null, args: ['--url', `https://example.test/${songId}`] })
    return { runner, runs, changes, added, job, refuseToStart: (error: Error | null) => (refuse = error) }
  }

  it('makes one song at a time, in the order they were asked for', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('first'))
    runner.start(job('second'))
    await settle()
    expect(runs).toHaveLength(1)
    expect(runs[0].args).toEqual(['process', '--url', 'https://example.test/first', '--out-dir', '/music/Utabako'])
    expect(runner.list().map((j) => [j.songId, j.status])).toEqual([['first', 'running'], ['second', 'waiting']])

    runs[0].emit({ type: 'done', manifest, path: '/music/Utabako/first.uta' } as PipelineEvent)
    runs[0].finish()
    await settle()
    expect(runs).toHaveLength(2)
    expect(runs[1].args).toContain('https://example.test/second')
  })

  it('adds a finished song to the library and takes it off the list', async () => {
    const { runner, runs, added, job } = await setup()
    runner.start(job('abc'))
    await settle()
    runs[0].emit({ type: 'done', manifest, path: '/music/Utabako/A song [abc].uta' } as PipelineEvent)
    runs[0].finish()
    await settle()
    expect(added).toEqual([[manifest, '/music/Utabako/A song [abc].uta']])
    expect(runner.list()).toEqual([])
  })

  it('shows progress as it is reported, keeping the last message', async () => {
    const { runner, runs, changes, job } = await setup()
    runner.start(job('abc'))
    await settle()
    changes.mockClear()
    runs[0].emit({ type: 'progress', pct: 10, stage: 'download', message: 'Downloading' } as PipelineEvent)
    runs[0].emit({ type: 'progress', pct: 35, stage: 'separate' } as PipelineEvent)
    expect(runner.get('abc')?.progress).toEqual({ pct: 35, stage: 'separate', message: 'Downloading' })
    expect(changes).toHaveBeenCalledTimes(2)
  })

  it('marks a song that failed, says why, and carries on with the next', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('bad'))
    runner.start(job('good'))
    await settle()
    runs[0].fail('That video is private.')
    await settle()
    expect(runner.get('bad')).toMatchObject({ status: 'failed', error: 'That video is private.' })
    expect(runs).toHaveLength(2)
    expect(runner.get('good')?.status).toBe('running')
  })

  it('marks a song failed when the processor cannot even start', async () => {
    // This used to leave the song "running" for ever, and nothing after it was ever made.
    const { runner, runs, job, refuseToStart } = await setup()
    refuseToStart(new Error('Could not find `uv`, which runs the song processor.'))
    runner.start(job('abc'))
    await settle()
    expect(runner.get('abc')).toMatchObject({ status: 'failed', error: 'Could not find `uv`, which runs the song processor.' })

    refuseToStart(null) // uv has been installed: the next song goes ahead
    runner.start(job('next'))
    await settle()
    expect(runs).toHaveLength(1)
    expect(runner.get('next')?.status).toBe('running')
  })

  it('treats a run that ends without a song as a failure', async () => {
    const { runner, runs, added, job } = await setup()
    runner.start(job('abc'))
    await settle()
    runs[0].finish()
    await settle()
    expect(runner.get('abc')).toMatchObject({ status: 'failed', error: 'Processing ended without producing a song.' })
    expect(added).toEqual([])
  })

  it('ignores a second request for a song already on its way, but retries one that failed', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('abc'))
    runner.start(job('abc'))
    await settle()
    expect(runs).toHaveLength(1)
    runs[0].fail('No connection.')
    await settle()
    runner.start(job('abc'))
    await settle()
    expect(runs).toHaveLength(2)
    expect(runner.get('abc')).toMatchObject({ status: 'running', error: null })
  })

  it('clears a failed song from the list on request, and only a failed one', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('abc'))
    await settle()
    runner.dismiss('abc')
    expect(runner.get('abc')?.status).toBe('running')
    runs[0].fail('No connection.')
    await settle()
    runner.dismiss('abc')
    expect(runner.list()).toEqual([])
  })

  it('starts nothing while it is held, and carries on in order when let go', async () => {
    const { runner, runs, changes, job } = await setup()
    runner.setHeld(true)
    runner.start(job('abc'))
    runner.start(job('def'))
    await settle()
    expect(runs).toHaveLength(0)
    expect(runner.list().map((each) => [each.songId, each.status, each.held])).toEqual([
      ['abc', 'waiting', true],
      ['def', 'waiting', true],
    ])

    changes.mockClear()
    runner.setHeld(false)
    await settle()
    expect(changes).toHaveBeenCalled()
    expect(runs).toHaveLength(1)
    expect(runs[0].args).toContain('https://example.test/abc')
    expect(runner.list().some((each) => each.held)).toBe(false)
  })

  it('marks the song under way as held too, and does not start the next one when it ends mid-hold', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('abc'))
    runner.start(job('def'))
    await settle()
    runner.setHeld(true)
    expect(runner.held).toBe(true)
    expect(runner.list().map((each) => [each.status, each.held])).toEqual([
      ['running', true],
      ['waiting', true],
    ])
    // The one under way is paused by the processor itself; if it does finish, the next still waits.
    runs[0].emit({ type: 'done', path: '/music/Utabako/abc.uta', manifest })
    runs[0].finish()
    await settle()
    expect(runs).toHaveLength(1)
    runner.setHeld(false)
    await settle()
    expect(runs).toHaveLength(2)
  })

  it('does not call a failed song held', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('abc'))
    await settle()
    runs[0].fail('No connection.')
    await settle()
    runner.setHeld(true)
    expect(runner.list()[0]).toMatchObject({ status: 'failed' })
    expect(runner.list()[0].held).toBeUndefined()
  })

  it('says nothing when told to hold while already holding', async () => {
    const { runner, changes } = await setup()
    runner.setHeld(true)
    changes.mockClear()
    runner.setHeld(true)
    expect(changes).not.toHaveBeenCalled()
  })

  it('hands each run the extra environment it was given, asked for as the run starts', async () => {
    vi.resetModules()
    const { JobRunner } = await import('./pipeline')
    const seen: Array<Record<string, string> | undefined> = []
    const pipeline = {
      run(_args: string[], _onEvent: unknown, env?: Record<string, string>) {
        seen.push(env)
        return { done: new Promise<void>(() => undefined), child: { kill: vi.fn() } }
      },
    }
    let gentle = false
    const runner = new JobRunner(pipeline as never, '/music/Utabako', () => undefined, async () => undefined, () => ({ UTABAKO_HOLD_FILE: '/data/processing-hold', ...(gentle ? { UTABAKO_GENTLE: '1' } : {}) }))
    gentle = true
    runner.start({ songId: 'abc', title: 'abc', thumbnail: null, args: [] })
    await settle()
    expect(seen).toEqual([{ UTABAKO_HOLD_FILE: '/data/processing-hold', UTABAKO_GENTLE: '1' }])
  })

  it('stops the processor when the app quits', async () => {
    const { runner, runs, job } = await setup()
    runner.start(job('abc'))
    await settle()
    runner.stopAll()
    expect(runs[0].child.kill).toHaveBeenCalled()
  })
})
