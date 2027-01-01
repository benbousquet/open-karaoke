/**
 * What this phone remembers between visits, in the browser's own storage:
 * who is singing, which queue entries it added, the songs it picked before,
 * its language, and the id the computer knows it by.
 */

/** A song this phone added before: one from the library, or a YouTube video. */
export interface Pick {
  songId?: string
  videoId?: string
  title: string
}

const KEEP_MINE = 50
const KEEP_PICKS = 30

/** What a pick is known by, whichever kind it is. */
export const pickId = (pick: { songId?: string; videoId?: string }): string | undefined => pick.songId ?? pick.videoId

/** The picks with `pick` put first, any earlier copy of it dropped, and the oldest let go. */
export function rememberPick(picks: Pick[], pick: Pick): Pick[] {
  return [pick, ...picks.filter((other) => pickId(other) !== pickId(pick))].slice(0, KEEP_PICKS)
}

/** The ids of this phone's own queue entries with one more added; only the latest are kept. */
export function rememberMine(mine: string[], id: string): string[] {
  return [...new Set([...mine, id])].slice(-KEEP_MINE)
}

/** A stored list, or an empty one if nothing (or nonsense) is stored. */
export function readList<T>(text: string | null | undefined): T[] {
  try {
    const value: unknown = JSON.parse(text || '[]')
    return Array.isArray(value) ? (value as T[]) : []
  } catch {
    return []
  }
}

/** A random id for this device, so it can change and remove the songs it added (and only those). */
export function clientId(): string {
  const saved = localStorage.getItem('clientId')
  if (saved) return saved
  const made = crypto.getRandomValues(new Uint32Array(4)).join('-')
  localStorage.setItem('clientId', made)
  return made
}

export const savedSinger = (): string => (localStorage.getItem('singer') || '').trim()
