import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Job, PipelineEvent, SearchResult, SongManifest, VideoInfo } from '@shared/types'

const home = os.homedir()
const windows = process.platform === 'win32'
// Apps started from the Dock or a desktop launcher get a bare PATH, so add the
// folders where tools are usually installed. An installed app brings its own
// `uv` and lends the downloader its own JavaScript engine (see `ownTools`), so
// these folders matter when it is run from source.
const EXTRA_PATH = windows
  ? [
      path.join(home, '.local', 'bin'),
      path.join(home, '.cargo', 'bin'),
      path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'),
      path.join(home, 'scoop', 'shims'),
    ]
  : [
      path.join(home, '.local/bin'),
      path.join(home, '.cargo/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/snap/bin',
      path.join(home, '.asdf/shims'),
      path.join(home, '.bun/bin'),
    ]

/** The two programs the song processor needs, when the app can supply them itself. */
export interface Tools {
  /** The copy of `uv` that came with the app. Used if it is there; otherwise the system is searched. */
  uv?: string
  /** A program that behaves like Node when `ELECTRON_RUN_AS_NODE` is set: Electron itself. */
  node?: string
}

/**
 * What the app brings with it, so nothing has to be installed beside it.
 *
 * `uv` is a file in `binDir` (an installed app has one; run from source there
 * is none, and the system's is used). The JavaScript engine the downloader
 * needs is Electron: started with `ELECTRON_RUN_AS_NODE=1` it is Node. On a
 * Mac the "Helper" copy is the one to start, because it never shows in the Dock.
 */
export function ownTools(binDir?: string): Tools {
  const helper = (process as { helperExecPath?: string }).helperExecPath
  return {
    uv: binDir ? path.join(binDir, windows ? 'uv.exe' : 'uv') : undefined,
    node: process.versions.electron ? helper || process.execPath : undefined,
  }
}

function findUv(own?: string): string {
  if (own && existsSync(own)) return own
  const folders = [...(process.env.PATH ?? '').split(path.delimiter), ...EXTRA_PATH]
  for (const folder of folders) {
    const candidate = path.join(folder, windows ? 'uv.exe' : 'uv')
    if (folder && existsSync(candidate)) return candidate
  }
  throw new Error('Could not find `uv`, which runs the song processor. Install it from https://docs.astral.sh/uv/ and start Open Karaoke again.')
}

/**
 * Runs the Python pipeline and reads the JSON lines it prints.
 * One instance per app; `pipelineDir` is the folder holding pyproject.toml.
 *
 * `envDir` is where the Python libraries are installed. Run from source they
 * go in the project's own `.venv`. An installed app cannot write inside
 * itself, so it names a folder it owns, and `--frozen` keeps `uv` from trying
 * to rewrite the lock file that ships with the app.
 *
 * `tools` are the programs the app supplies itself (see `ownTools`).
 */
export class Pipeline {
  constructor(
    private readonly pipelineDir: string,
    private readonly envDir?: string,
    private readonly tools: Tools = {},
  ) {}

  /**
   * Start a pipeline command. Resolves when it exits cleanly.
   * @param extraEnv more for the processor's environment (see `JobRunner`, which names the hold file there)
   */
  run(args: string[], onEvent: (event: PipelineEvent) => void, extraEnv: Record<string, string> = {}): { done: Promise<void>; child: ChildProcess } {
    const child = spawn(findUv(this.tools.uv), ['run', '--project', this.pipelineDir, ...(this.envDir ? ['--frozen'] : []), 'python', '-W', 'ignore', '-m', 'utabako_pipeline', ...args], {
      env: {
        ...process.env,
        PATH: [process.env.PATH, ...EXTRA_PATH].filter(Boolean).join(path.delimiter),
        ...(this.envDir ? { UV_PROJECT_ENVIRONMENT: this.envDir } : {}),
        // The downloader starts this program as its JavaScript engine (see `js_runtime_args` in download.py).
        ...(this.tools.node ? { UTABAKO_NODE: this.tools.node, ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let failure: string | null = null
    let stderrTail = ''
    child.stderr!.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000)
    })
    createInterface({ input: child.stdout! }).on('line', (line) => {
      if (!line.startsWith('{')) return
      try {
        const event = JSON.parse(line) as PipelineEvent
        if (event.type === 'error') failure = event.message
        onEvent(event)
      } catch {
        // not one of ours
      }
    })

    const done = new Promise<void>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code) => {
        if (code === 0) resolve()
        else reject(new Error(failure ?? `Song processor stopped (code ${code}). ${stderrTail.trim().split('\n').pop() ?? ''}`))
      })
    })
    return { done, child }
  }

  async info(url: string): Promise<VideoInfo> {
    let info: VideoInfo | null = null
    await this.run(['info', '--url', url], (event) => {
      if (event.type === 'info') info = event
    }).done
    if (!info) throw new Error('Could not read that video.')
    return info
  }

  async search(query: string): Promise<SearchResult[]> {
    let results: SearchResult[] = []
    await this.run(['search', '--query', query, '--limit', '10'], (event) => {
      if (event.type === 'results') results = event.results
    }).done
    return results
  }
}

export interface JobRequest {
  songId: string
  title: string
  thumbnail: string | null
  /** Arguments after `process`, e.g. ['--url', ...]. */
  args: string[]
}

/**
 * Processes songs one at a time.
 *
 * One at a time on purpose: vocal removal uses most of the machine, and two
 * runs side by side would both be slower and could make playback stutter.
 *
 * It can be held (efficiency mode does this while someone is singing). Held,
 * it starts nothing new, and says so on every song in its list. The song
 * already being made is paused by the processor itself, which watches the hold
 * file named in its environment (`HoldLease` in hold.ts, `progress.py`).
 */
export class JobRunner {
  private jobs = new Map<string, Job & { args: string[] }>()
  private running = false
  private isHeld = false
  private children = new Set<ChildProcess>()

  constructor(
    private readonly pipeline: Pipeline,
    private readonly outDir: string,
    private readonly onChange: () => void,
    private readonly onDone: (manifest: SongManifest, file: string) => Promise<void>,
    /** More for each run's environment, asked for as the run starts. */
    private readonly runEnv: () => Record<string, string> = () => ({}),
  ) {}

  list(): Job[] {
    return [...this.jobs.values()].map(({ args: _args, ...job }) => (this.isHeld && job.status !== 'failed' ? { ...job, held: true } : job))
  }

  get held(): boolean {
    return this.isHeld
  }

  /** Hold everything back, or let it go again. Letting go starts the next song that was waiting. */
  setHeld(held: boolean): void {
    if (held === this.isHeld) return
    this.isHeld = held
    this.onChange()
    if (!held) void this.pump()
  }

  get(songId: string): Job | undefined {
    return this.jobs.get(songId)
  }

  start(request: JobRequest): void {
    const existing = this.jobs.get(request.songId)
    if (existing && existing.status !== 'failed') return
    this.jobs.set(request.songId, { ...request, status: 'waiting', progress: null, error: null })
    this.onChange()
    void this.pump()
  }

  dismiss(songId: string): void {
    if (this.jobs.get(songId)?.status === 'failed') {
      this.jobs.delete(songId)
      this.onChange()
    }
  }

  stopAll(): void {
    for (const child of this.children) child.kill()
  }

  private async pump(): Promise<void> {
    if (this.running || this.isHeld) return
    const job = [...this.jobs.values()].find((j) => j.status === 'waiting')
    if (!job) return
    this.running = true
    job.status = 'running'
    this.onChange()

    let finished: { manifest: SongManifest; path: string } | null = null
    let child: ChildProcess | undefined
    try {
      // Inside the `try`: if the processor cannot even start (no `uv`), the
      // song is marked failed with the reason instead of waiting forever.
      const started = this.pipeline.run(['process', ...job.args, '--out-dir', this.outDir], (event) => {
        if (event.type === 'progress') {
          job.progress = { pct: event.pct, stage: event.stage, message: event.message ?? job.progress?.message ?? null }
          this.onChange()
        } else if (event.type === 'done') {
          finished = { manifest: event.manifest, path: event.path }
        }
      }, this.runEnv())
      child = started.child
      this.children.add(child)
      await started.done
      const result = finished as { manifest: SongManifest; path: string } | null
      if (!result) throw new Error('Processing ended without producing a song.')
      await this.onDone(result.manifest, result.path)
      this.jobs.delete(job.songId)
    } catch (error) {
      job.status = 'failed'
      job.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (child) this.children.delete(child)
      this.running = false
      this.onChange()
      void this.pump()
    }
  }
}
