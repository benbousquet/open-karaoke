import { randomUUID } from 'node:crypto'

/** A request to sing, before its status is worked out. */
export interface QueueEntry {
  id: string
  singer: string
  songId: string
  title: string
  artist: string
  thumbnail: string | null
  /** Semitones from the original key that this person wants to sing it in. */
  key: number
}

/**
 * Who sings what, in order. Knows nothing about files or processing: an
 * entry is just "this person wants that song id".
 */
export class SingQueue {
  private entries: QueueEntry[] = []
  nowPlaying: QueueEntry | null = null

  constructor(private readonly onChange: () => void = () => {}) {}

  list(): QueueEntry[] {
    return [...this.entries]
  }

  add(entry: Omit<QueueEntry, 'id'>): QueueEntry {
    const created = { ...entry, id: randomUUID(), singer: entry.singer.trim().slice(0, 24) || 'Guest' }
    this.entries.push(created)
    this.onChange()
    return created
  }

  remove(id: string): void {
    this.entries = this.entries.filter((entry) => entry.id !== id)
    this.onChange()
  }

  /** Move an entry up (-1) or down (+1). */
  move(id: string, delta: number): void {
    const from = this.entries.findIndex((entry) => entry.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= this.entries.length) return
    const [entry] = this.entries.splice(from, 1)
    this.entries.splice(to, 0, entry)
    this.onChange()
  }

  /** Find an entry, whether it is waiting or being sung right now. */
  find(id: string): QueueEntry | undefined {
    return this.nowPlaying?.id === id ? this.nowPlaying : this.entries.find((entry) => entry.id === id)
  }

  /** Change the key an entry will be (or is being) sung in. Returns the entry if it changed. */
  setKey(id: string, key: number): QueueEntry | undefined {
    const entry = this.find(id)
    if (!entry || !Number.isInteger(key) || Math.abs(key) > 6 || entry.key === key) return undefined
    entry.key = key
    this.onChange()
    return entry
  }

  /** Put an entry at a given place in the line (0 is next to sing). */
  moveTo(id: string, index: number): void {
    const from = this.entries.findIndex((entry) => entry.id === id)
    if (from < 0 || !Number.isInteger(index)) return
    const to = Math.min(Math.max(index, 0), this.entries.length - 1)
    if (to === from) return
    const [entry] = this.entries.splice(from, 1)
    this.entries.splice(to, 0, entry)
    this.onChange()
  }

  /**
   * Take the next entry whose song is ready and make it the current one.
   * Entries still processing keep their place in line.
   */
  next(isReady: (songId: string) => boolean): QueueEntry | null {
    const index = this.entries.findIndex((entry) => isReady(entry.songId))
    this.nowPlaying = index < 0 ? null : this.entries.splice(index, 1)[0]
    this.onChange()
    return this.nowPlaying
  }

  /** Sing something straight away without it having been queued. */
  playNow(entry: Omit<QueueEntry, 'id'>): QueueEntry {
    this.nowPlaying = { ...entry, id: randomUUID() }
    this.onChange()
    return this.nowPlaying
  }

  finish(): void {
    this.nowPlaying = null
    this.onChange()
  }
}
