import { rmSync, writeFileSync } from 'node:fs'

/** The hold is renewed this often while it lasts. The processor treats one older than 30 seconds as abandoned. */
export const RENEW_EVERY_MS = 5000

/**
 * Tells the song processor to pause, in a way that works the same on a Mac,
 * on Windows and on Linux: a file. While the file is there and fresh, the
 * processor waits at its next checkpoint (see `wait_while_held` in
 * pipeline/utabako_pipeline/progress.py); when it goes, the processor carries on.
 *
 * It is a lease, not a switch: the file is rewritten every few seconds for as
 * long as the hold lasts, and the processor ignores one that has gone stale.
 * So if the app is closed or crashes mid-hold, a song being made is not left
 * waiting for ever; it finishes by itself, as it would have without the mode.
 *
 * (Stopping the processor with a signal would be immediate, but there is no
 * such signal on Windows, it does not reach the programs the processor starts,
 * and a stopped program whose app has gone stays stopped until a restart.)
 */
export class HoldLease {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    readonly file: string,
    private readonly renewEveryMs = RENEW_EVERY_MS,
  ) {
    // A hold left behind by a run of the app that did not end tidily means nothing now.
    this.remove()
  }

  get held(): boolean {
    return this.timer != null
  }

  set(held: boolean): void {
    if (held === this.held) return
    if (held) {
      this.write()
      this.timer = setInterval(() => this.write(), this.renewEveryMs)
      // Never the reason the app stays open.
      this.timer.unref?.()
    } else {
      clearInterval(this.timer!)
      this.timer = null
      this.remove()
    }
  }

  private write(): void {
    try {
      writeFileSync(this.file, String(Date.now()))
    } catch {
      // Nowhere to write: new songs are still held back by the app itself; only the one under way runs on.
    }
  }

  private remove(): void {
    try {
      rmSync(this.file, { force: true })
    } catch {
      // not there, or not ours to remove: either way there is no fresh hold
    }
  }
}
