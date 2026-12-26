import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Job, PipelineEvent, SearchResult, SongManifest, VideoInfo } from '@shared/types'

const home = os.homedir()
const windows = process.platform === 'win32'
// Apps started from the Dock or a desktop launcher get a bare PATH, so add the
// folders where `uv` and Node (which the downloader uses) are usually installed.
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

function findUv(): string {
  const folders = [...(process.env.PATH ?? '').split(path.delimiter), ...EXTRA_PATH]
  for (const folder of folders) {
    const candidate = path.join(folder, windows ? 'uv.exe' : 'uv')
    if (folder && existsSync(candidate)) return candidate
  }
  throw new Error('Could not find `uv`, which runs the song processor. Install it from https://docs.astral.sh/uv/ and start Songverse again.')
}

/**
 * Runs the Python pipeline and reads the JSON lines it prints.
 * One instance per app; `pipelineDir` is the folder holding pyproject.toml.
 *
 * `envDir` is where the Python libraries are installed. Run from source they
 * go in the project's own `.venv`. An installed app cannot write inside
 * itself, so it names a folder it owns, and `--frozen` keeps `uv` from trying
 * to rewrite the lock file that ships with the app.
 */
export class Pipeline {
  constructor(
    private readonly pipelineDir: string,
    private readonly envDir?: string,
  ) {}

  /** Start a pipeline command. Resolves when it exits cleanly. */
  run(args: string[], onEvent: (event: PipelineEvent) => void): { done: Promise<void>; child: ChildProcess } {
    const child = spawn(findUv(), ['run', '--project', this.pipelineDir, ...(this.envDir ? ['--frozen'] : []), 'python', '-W', 'ignore', '-m', 'utabako_pipeline', ...args], {
      env: {
        ...process.env,
        PATH: [process.env.PATH, ...EXTRA_PATH].filter(Boolean).join(path.delimiter),
        ...(this.envDir ? { UV_PROJECT_ENVIRONMENT: this.envDir } : {}),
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
 */
export class JobRunner {
  private jobs = new Map<string, Job & { args: string[] }>()
  private running = false
  private children = new Set<ChildProcess>()

  constructor(
    private readonly pipeline: Pipeline,
    private readonly outDir: string,
    private readonly onChange: () => void,
    private readonly onDone: (manifest: SongManifest, file: string) => Promise<void>,
  ) {}

  list(): Job[] {
    return [...this.jobs.values()].map(({ args: _args, ...job }) => job)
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
    if (this.running) return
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
      })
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
