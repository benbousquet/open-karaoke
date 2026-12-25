/** Choosing songs to recommend: more by artists sung lately, then by artists in the library. */

import type { SearchResult } from './types'

/** One song being sung, as remembered for recommendations. */
export interface SungSong {
  songId: string
  artist: string
  at: string
}

export interface ArtistPick {
  artist: string
  /** `sung`: this artist was sung recently. `library`: a song of theirs is in the library. */
  reason: 'sung' | 'library'
}

/** A row of new songs by one artist. */
export interface Recommendation extends ArtistPick {
  results: SearchResult[]
}

/** Videos shorter or longer than this are rarely one song. */
const MIN_SECONDS = 90
const MAX_SECONDS = 9 * 60
/** Versions with no singer on them: there would be no melody to follow. */
const NO_VOCALS = /karaoke|カラオケ|instrumental|off[ -]?vocal|インスト|backing track/i

/** For telling two spellings of one name apart from two names. */
export function plainName(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[([【「『].*?[)\]】」』]/g, ' ') // (Official Video), [MV] and the like
    .replace(/official|music video|lyric video|\bmv\b|\bhd\b|\b4k\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Whose songs to look for: the artists sung most recently, then artists with
 * songs in the library (newest first), each once.
 */
export function pickArtists(history: SungSong[], library: { artist: string; createdAt: string }[], limit = 3): ArtistPick[] {
  const picks: ArtistPick[] = []
  const seen = new Set<string>()
  const offer = (artist: string, reason: ArtistPick['reason']) => {
    const key = plainName(artist)
    if (!key || seen.has(key) || picks.length >= limit) return
    seen.add(key)
    picks.push({ artist: artist.trim(), reason })
  }
  for (const sung of history) offer(sung.artist, 'sung')
  for (const song of [...library].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) offer(song.artist, 'library')
  return picks
}

/**
 * From a search for an artist, the videos worth offering: real songs with a
 * singer, not already owned or being prepared, and each song only once.
 */
export function pickNewSongs(results: SearchResult[], owned: { id: string; title: string }[], artist: string, limit = 4): SearchResult[] {
  const ownedIds = new Set(owned.map((song) => song.id))
  const strip = (title: string) => plainName(title).replace(plainName(artist), ' ').replace(/\s+/g, ' ').trim()
  const taken = new Set(owned.map((song) => strip(song.title)).filter(Boolean))
  const picked: SearchResult[] = []
  for (const result of results) {
    if (picked.length >= limit) break
    if (ownedIds.has(result.videoId) || NO_VOCALS.test(result.title)) continue
    if (result.duration != null && (result.duration < MIN_SECONDS || result.duration > MAX_SECONDS)) continue
    const name = strip(result.title)
    if (!name || taken.has(name)) continue
    taken.add(name)
    picked.push(result)
  }
  return picked
}
