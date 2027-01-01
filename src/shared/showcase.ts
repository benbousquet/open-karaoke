/** What the Home screen shows: a few songs to cycle through, and the top scores. */
import type { ScoreEntry } from './scoreboard'
import type { LibrarySong } from './types'

export interface TopScore {
  song: LibrarySong
  entry: ScoreEntry
  /** Its place among all the songs' top scores, counting from 1. */
  place: number
}

/** The songs to show off, newest first, and never more than `most`. */
export function featured(library: LibrarySong[], most = 12): LibrarySong[] {
  return [...library].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, most)
}

/** Every song's top score, highest first. Songs nobody has scored on are left out. */
export function topScores(library: LibrarySong[]): TopScore[] {
  return library
    .flatMap((song) => (song.best ? [{ song, entry: song.best }] : []))
    .sort((a, b) => b.entry.score - a.entry.score || a.song.title.localeCompare(b.song.title))
    .map((top, index) => ({ ...top, place: index + 1 }))
}

/** `items` cut into pages of `size`; the last page may be short. */
export function pages<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size))
  return out
}

/** The index after `index`, going round; `step` may be negative. Zero when there is nothing to step through. */
export function stepRound(index: number, step: number, length: number): number {
  return length > 0 ? (((index + step) % length) + length) % length : 0
}
