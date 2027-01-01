import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * The ffmpeg the song processor sets up for itself. It is there once any song has been made.
 * The folder is chosen the same way as `cache_bin()` in pipeline/utabako_pipeline/download.py;
 * the two must agree.
 */
export const FFMPEG =
  process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Caches', 'Utabako', 'bin', 'ffmpeg')
    : process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Utabako', 'bin', 'ffmpeg.exe')
      : path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'utabako', 'bin', 'ffmpeg')
const RATE = 44100
/** A render that has not finished by now is stuck, and is given up on. */
const RENDER_TIMEOUT_MS = 60_000

type Role = 'instrumental' | 'vocals'
const BITRATE: Record<Role, string> = { instrumental: '192k', vocals: '128k' }

/** The file a song's audio is kept in for a key other than its own. */
export const keyedName = (role: Role, shift: number): string => `${role}.key${shift > 0 ? '+' : ''}${shift}.m4a`

/**
 * The ffmpeg filter that moves audio up or down by `semitones` at the same speed.
 * Replaying it faster raises the pitch (and the speed); `atempo` then stretches
 * time back without touching the pitch. The Python side has the same filter.
 */
function shiftFilter(semitones: number): string {
  const factor = 2 ** (semitones / 12)
  return `asetrate=${(RATE * factor).toFixed(3)},aresample=${RATE},atempo=${(1 / factor).toFixed(6)}`
}

function render(source: string, target: string, shift: number, bitrate: string, gentle: boolean): Promise<void> {
  // Written under another name first, so a half-made file is never mistaken for a finished one.
  const partial = target.replace(/\.m4a$/, `.partial-${process.pid}.m4a`)
  // The quick encoder: a whole song in about a second, where the thorough one takes four.
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-af', shiftFilter(shift), '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', bitrate, partial]
  const child = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  // A render nobody is waiting for steps aside for the singing. (Lowering the
  // priority this way works on every system; `nice` exists only on some.)
  if (gentle && child.pid) {
    try {
      os.setPriority(child.pid, 10)
    } catch {
      // it has already finished, or the system refused: it runs at normal priority
    }
  }
  return new Promise<void>((resolve, reject) => {
    let complaint = ''
    child.stderr!.on('data', (chunk: Buffer) => {
      complaint = (complaint + chunk.toString('utf8')).slice(-400)
    })
    const fail = (reason: Error) => {
      void fs.rm(partial, { force: true })
      reject(reason)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error('Changing the key took too long.'))
    }, RENDER_TIMEOUT_MS)
    child.on('error', (reason) => {
      clearTimeout(timer)
      fail(reason)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) return fail(new Error(`Could not change the key. ${complaint.trim()}`))
      fs.rename(partial, target).then(resolve, fail)
    })
  })
}

/**
 * Makes a song's audio in other keys, once per song and key.
 *
 * The backing track and the guide vocal are rendered at the same time. Asking
 * twice for the same key waits for the one render. After a key has been made,
 * the keys one step either side are made quietly too, since a singer who is
 * adjusting the key will most likely press again.
 */
export class KeyShifter {
  private readonly inFlight = new Map<string, Promise<void>>()
  private warming: Promise<void> = Promise.resolve()

  /**
   * @param fallback how to render when ffmpeg has not been set up yet: through the song processor.
   * @param limit    the furthest a song may be moved, in semitones.
   */
  constructor(
    private readonly fallback: (dir: string, shift: number) => Promise<void>,
    private readonly limit: number,
  ) {}

  /** Resolves once the song in `dir` exists in this key. */
  ensure(dir: string, files: Partial<Record<Role, string>>, shift: number, gentle = false): Promise<void> {
    if (shift === 0) return Promise.resolve()
    const id = `${dir}|${shift}`
    const running = this.inFlight.get(id)
    if (running) return running
    const work = this.make(dir, files, shift, gentle).finally(() => this.inFlight.delete(id))
    this.inFlight.set(id, work)
    return work
  }

  /** Make the keys either side of `shift` in the background, one at a time. */
  warm(dir: string, files: Partial<Record<Role, string>>, shift: number): void {
    for (const next of [shift + Math.sign(shift), shift - Math.sign(shift)]) {
      if (next === 0 || Math.abs(next) > this.limit) continue
      this.warming = this.warming.then(() => this.ensure(dir, files, next, true)).catch(() => undefined)
    }
  }

  private async make(dir: string, files: Partial<Record<Role, string>>, shift: number, gentle: boolean): Promise<void> {
    const jobs = (['instrumental', 'vocals'] as const)
      .map((role) => ({ role, source: files[role] && path.join(dir, files[role]), target: path.join(dir, keyedName(role, shift)) }))
      .filter((job): job is { role: Role; source: string; target: string } => job.source != null && existsSync(job.source) && !existsSync(job.target))
    if (jobs.length === 0) return
    if (!existsSync(FFMPEG)) return this.fallback(dir, shift)
    await Promise.all(jobs.map((job) => render(job.source, job.target, shift, BITRATE[job.role], gentle)))
  }
}
