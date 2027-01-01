import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { cleanDraft, POLISH_LENGTH_SLACK_SECONDS, withoutCover, withoutPolish, type CoverSound, type Performance } from '@shared/performance'
import { cleanPolish } from '@shared/polish'
import { readWavHeader } from '@shared/wav'

/** Turns a WAV file into a smaller file that loses nothing, and resolves once it is written. Rejects if it cannot. */
export type Shrink = (wav: string, target: string) => Promise<void>

const SOUND_NAME = /^[\w-]+(\.polished)?\.(wav|flac)$/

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

  /** Rewrite a recording (or its polished copy) as FLAC in the background. The WAV stays if that fails. */
  private async makeSmaller(id: string, which: CoverSound = 'original'): Promise<void> {
    const named = (performance: Performance | undefined): string | undefined => (which === 'original' ? performance?.cover?.file : performance?.cover?.polished?.file)
    const from = named(this.get(id))
    if (!this.shrink || !from || !from.endsWith('.wav')) return
    const wav = path.join(this.coversDir, from)
    const file = from.replace(/\.wav$/, '.flac')
    const target = path.join(this.coversDir, file)
    // Written under a name of its own first, so two rewrites of the same cover cannot trip over each other.
    const draft = path.join(this.coversDir, `.${randomBytes(4).toString('hex')}-${file}`)
    try {
      // Read before the rewrite: a newer polish saved meanwhile has the same name and must not be mistaken for this one.
      const before = await fs.stat(wav)
      await this.shrink(wav, draft)
      const { size } = await fs.stat(draft)
      const after = await fs.stat(wav).catch(() => null)
      // Deleted, or replaced, while it was being rewritten: nothing of this rewrite is kept.
      if (named(this.get(id)) !== from || !after || after.mtimeMs !== before.mtimeMs) return void (await fs.rm(draft, { force: true }))
      await fs.rename(draft, target)
      this.performances = this.performances.map((each) => {
        if (each.id !== id || !each.cover) return each
        if (which === 'original') return { ...each, cover: { ...each.cover, file, bytes: size } }
        return each.cover.polished ? { ...each, cover: { ...each.cover, polished: { ...each.cover.polished, file, bytes: size } } } : each
      })
      await this.write()
      await fs.rm(wav, { force: true })
    } catch {
      await fs.rm(draft, { force: true }).catch(() => undefined)
    }
  }

  /**
   * Where a performance's cover is on disk, or null if it has none. Without
   * `which`, the polished copy when there is one, otherwise the recording:
   * what should be heard. `'original'` is always the recording as it was made.
   */
  coverPath(id: string, which?: CoverSound): string | null {
    const cover = this.get(id)?.cover
    const polished = cover?.polished?.file
    const file = which === 'original' ? cover?.file : which === 'polished' ? polished : (polished ?? cover?.file)
    if (!file || !SOUND_NAME.test(file)) return null
    const full = path.join(this.coversDir, file)
    if (existsSync(full)) return full
    // A polished copy that has gone missing: the recording is still there.
    return which == null && polished ? this.coverPath(id, 'original') : null
  }

  /** A cover's bytes, for the window to play. */
  async coverBytes(id: string, which?: CoverSound): Promise<Uint8Array | null> {
    const file = this.coverPath(id, which)
    return file ? fs.readFile(file) : null
  }

  /**
   * Keep a polished copy of a cover beside the recording, replacing any
   * earlier one. The recording itself is not touched. `wav` must be a sound
   * file as long as the recording; `settings` say how it was made, so the
   * polish can be opened again and changed.
   */
  async polish(id: string, wav: Uint8Array, settings: unknown): Promise<Performance[]> {
    const cover = this.get(id)?.cover
    const header = readWavHeader(wav)
    if (!cover || !header) throw new Error('That is not a cover.')
    if (Math.abs(header.seconds - cover.seconds) > POLISH_LENGTH_SLACK_SECONDS || header.sampleRate !== cover.sampleRate) throw new Error('The polished sound does not match the recording.')
    const before = cover.polished?.file
    const file = `${id}.polished.wav`
    await fs.mkdir(this.coversDir, { recursive: true })
    await fs.writeFile(path.join(this.coversDir, file), wav)
    this.performances = this.performances.map((each) => (each.id === id && each.cover ? { ...each, cover: { ...each.cover, polished: { file, bytes: wav.byteLength, settings: cleanPolish(settings) } } } : each))
    await this.write()
    if (before && before !== file && SOUND_NAME.test(before)) await fs.rm(path.join(this.coversDir, before), { force: true })
    void this.makeSmaller(id, 'polished')
    return this.performances
  }

  /** Go back to the recording as it was made: the polished copy is deleted, the recording was never changed. */
  async unpolish(id: string): Promise<Performance[]> {
    const file = this.get(id)?.cover?.polished?.file
    this.performances = withoutPolish(this.performances, id)
    await this.write()
    if (file && SOUND_NAME.test(file)) await fs.rm(path.join(this.coversDir, file), { force: true })
    return this.performances
  }

  /** Delete a performance's recording for good, and its polished copy with it. The performance stays in the history. */
  async deleteCover(id: string): Promise<Performance[]> {
    const cover = this.get(id)?.cover
    this.performances = withoutCover(this.performances, id)
    await this.write()
    for (const file of [cover?.file, cover?.polished?.file]) if (file && SOUND_NAME.test(file)) await fs.rm(path.join(this.coversDir, file), { force: true })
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
