/**
 * The singing screen, told as numbers to whoever is listening (see
 * src/shared/stageFeed.ts). The singing screen says what it is showing; a
 * watch party passes that on to the viewers who draw the screen themselves.
 *
 * While nobody listens this does nothing, and the singing screen is told so
 * (`wanted`), so a party of one costs the singer's computer nothing.
 */
import { inParts, type FeedFrame, type FeedMessage, type FeedResult, type FeedSong, type FeedState } from '@shared/stageFeed'

/**
 * The host's clock, in milliseconds. Counted the way the browser counts when
 * it stamps the sound it sends (steadily, from the moment the window opened),
 * so a viewer can line the two up.
 */
export const hostClock = (): number => performance.timeOrigin + performance.now()

/** Takes a message, whole or in parts. `light` marks one that may be left out if the listener is behind: a frame, soon replaced by the next. */
export type FeedListener = (parts: string[], light: boolean) => void

class StageFeed {
  private readonly listeners = new Set<FeedListener>()
  private song: FeedSong | null = null
  private snapshot: (() => FeedState) | null = null
  private result: FeedResult | null = null

  /** Whether anyone is listening. The singing screen gathers a frame's reading only if so. */
  get wanted(): boolean {
    return this.listeners.size > 0
  }

  private tell(message: FeedMessage, light = false, only?: FeedListener): void {
    const parts = inParts(JSON.stringify(message))
    if (only) only(parts, light)
    else for (const listener of this.listeners) listener(parts, light)
  }

  /** Start listening. A listener who arrives mid-song is told the song and where the run stands. Returns how to stop. */
  join(listener: FeedListener): () => void {
    this.listeners.add(listener)
    if (this.song && this.snapshot) {
      this.tell(this.song, false, listener)
      this.tell(this.snapshot(), false, listener)
      if (this.result) this.tell(this.result, false, listener)
    } else this.tell({ t: 'end', at: hostClock() }, false, listener)
    return () => void this.listeners.delete(listener)
  }

  /** A song has started. `snapshot` answers, whenever asked, where its run stands. */
  open(song: FeedSong, snapshot: () => FeedState): void {
    this.song = song
    this.snapshot = snapshot
    this.result = null
    if (!this.wanted) return
    this.tell(song)
    this.tell(snapshot())
  }

  /** The run changed other than by singing (a restart, a jump, a key change): say where it stands now. */
  state(): void {
    this.result = null
    if (this.wanted && this.snapshot) this.tell(this.snapshot())
  }

  /** The host has measured (or measured afresh) how late the sound it sends is. */
  lag(ms: number): void {
    this.tell({ t: 'lag', ms })
  }

  frame(frame: FeedFrame): void {
    this.tell(frame, true)
  }

  finished(result: FeedResult): void {
    this.result = result
    this.tell(result)
  }

  /** The singing screen closed. */
  close(): void {
    this.song = this.snapshot = this.result = null
    this.tell({ t: 'end', at: hostClock() })
  }
}

/** The one singing screen this window can show. */
export const stageFeed = new StageFeed()
