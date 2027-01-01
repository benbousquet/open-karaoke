import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { cleanDraft, withoutCover, type Performance } from '@shared/performance'
import { readWavHeader } from '@shared/wav'

/** Turns a WAV file into a smaller file that loses nothing, and resolves once it is written. Rejects if it cannot. */
export type Shrink = (wav: string, target: string) => Promise<void>

const SOUND_NAME = /^[\w-]+\.(wav|flac)$/

/**
 * Every past performance, and the recordings of the singers' voices.
 *
 * Both live in the app's own data folder on this computer: the list in
 * `performances.json`, the sound in `covers/`. Nothing here is ever put in a
 * song's `.uta` file, served to phones, or sent anywhere.
 *
 * A recording arrives as a WAV file. When the app has ffmpeg (it does once any
 * song has been made) the recording is then rewritten as FLAC, which is about
 * half the size and loses nothing.
 */
export class PerformanceStore {
  private performances: Performance[] = []
  private readonly listFile: string
  /** The folder the recordings are kept in. */
  readonly coversDir: string
  /** Writes of the list happen one after another, so a later one never loses to an earlier one. */
  private saving: Promise<void> = Promise.resolve()

  constructor(
    dir: string,
    private readonly shrink: Shrink | null = null,
  ) {
    this.listFile = path.join(dir, 'performances.json')
    this.coversDir = path.join(dir, 'covers')
    try {
      const saved: unknown = JSON.parse(readFileSync(this.listFile, 'utf8'))
      if (Array.isArray(saved)) this.performances = saved as Performance[]
    } catch {
      // nothing sung yet, or an unreadable file: start with an empty history
    }
  }

  /** Every performance, newest first. */
  list(): Performance[] {
    return this.performances
  }

  get(id: string): Performance | undefined {
    return this.performances.find((each) => each.id === id)
  }

  private write(): Promise<void> {
    const text = JSON.stringify(this.performances)
    this.saving = this.saving.then(() => fs.writeFile(this.listFile, text)).catch(() => undefined)
    return this.saving
  }

  /**
   * Keep a performance, with the recording of the voice if there is one.
   * `draft` comes from the window and is checked before anything is kept;
   * `wav` must be a sound file, or it is left out.
   */
  async add(draft: unknown, wav?: Uint8Array | null): Promise<Performance> {
    const cleaned = cleanDraft(draft)
    if (!cleaned) throw new Error('That is not a performance.')
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    const performance: Performance = { ...cleaned, id, cover: null }

    const header = wav && cleaned.cover ? readWavHeader(wav) : null
    if (wav && cleaned.cover && header && header.channels === 1) {
      await fs.mkdir(this.coversDir, { recursive: true })
      const file = `${id}.wav`
      await fs.writeFile(path.join(this.coversDir, file), wav)
      // How long it is and its sample rate are read from the file itself, not taken on trust.
      performance.cover = { ...cleaned.cover, file, bytes: wav.byteLength, seconds: header.seconds, sampleRate: header.sampleRate }
    }
    this.performances = [performance, ...this.performances]
    await this.write()
    if (performance.cover) void this.makeSmaller(id)
    return performance
  }

  /** Rewrite a recording as FLAC in the background. The WAV stays if that fails. */
  private async makeSmaller(id: string): Promise<void> {
    const cover = this.get(id)?.cover
    if (!this.shrink || !cover || !cover.file.endsWith('.wav')) return
    const wav = path.join(this.coversDir, cover.file)
    const file = `${id}.flac`
    const target = path.join(this.coversDir, file)
    try {
      await this.shrink(wav, target)
      const { size } = await fs.stat(target)
      const now = this.get(id)
      // Deleted while it was being rewritten: nothing of it is kept.
      if (!now?.cover || now.cover.file !== cover.file) return void (await fs.rm(target, { force: true }))
      this.performances = this.performances.map((each) => (each.id === id && each.cover ? { ...each, cover: { ...each.cover, file, bytes: size } } : each))
      await this.write()
      await fs.rm(wav, { force: true })
    } catch {
      await fs.rm(target, { force: true }).catch(() => undefined)
    }
  }

  /** Where a performance's recording is on disk, or null if it has none. */
  coverPath(id: string): string | null {
    const file = this.get(id)?.cover?.file
    if (!file || !SOUND_NAME.test(file)) return null
    const full = path.join(this.coversDir, file)
    return existsSync(full) ? full : null
  }

  /** The recording's bytes, for the window to play. */
  async coverBytes(id: string): Promise<Uint8Array | null> {
    const file = this.coverPath(id)
    return file ? fs.readFile(file) : null
  }

  /** Delete a performance's recording for good. The performance stays in the history. */
  async deleteCover(id: string): Promise<Performance[]> {
    const file = this.get(id)?.cover?.file
    this.performances = withoutCover(this.performances, id)
    await this.write()
    if (file && SOUND_NAME.test(file)) await fs.rm(path.join(this.coversDir, file), { force: true })
    return this.performances
  }

  /** Take a performance out of the history, and delete its recording with it. */
  async remove(id: string): Promise<Performance[]> {
    await this.deleteCover(id)
    this.performances = this.performances.filter((each) => each.id !== id)
    await this.write()
    return this.performances
  }
}
