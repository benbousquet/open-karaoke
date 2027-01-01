/** Deciding which new songs to offer on the Songs screen. */
import type { Recommendation } from '@shared/recommend'
import type { SearchResult } from '@shared/types'

/** The ids of songs that are here already or on their way, which are not offered again as new. */
export function knownIds(songs: { id: string }[], jobs: { songId: string }[]): Set<string> {
  return new Set([...songs.map((song) => song.id), ...jobs.map((job) => job.songId)])
}

/** Search results, less the ones already here. */
export function newOffers(results: SearchResult[], known: Set<string>): SearchResult[] {
  return results.filter((result) => !known.has(result.videoId))
}

/** Each artist's recommendations, less the songs already here; an artist with nothing left is dropped. */
export function recommendedGroups(rows: Recommendation[], known: Set<string>): Recommendation[] {
  return rows.map((group) => ({ ...group, results: newOffers(group.results, known) })).filter((group) => group.results.length > 0)
}

/** The songs someone holds a score on, the most recently won first. */
export function rankedByLatestWin<T extends { best: { at: string } | null }>(songs: T[]): T[] {
  return songs.filter((song) => song.best).sort((a, b) => b.best!.at.localeCompare(a.best!.at))
}
