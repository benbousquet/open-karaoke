/** Scores kept for each song: every singer's best, and the latest runs. */

export interface ScoreEntry {
  singer: string
  /** 0-100, to three decimal places. */
  score: number
  /** When it was sung (ISO date). */
  at: string
  /** The key it was sung in, in semitones from the original. */
  key: number
  /** Present on runs scored in easy mode. Runs without it were scored the standard way. */
  mode?: 'easy'
}

export interface SongScores {
  /** How many scored runs this song has had. */
  plays: number
  /** Each singer's best, highest first. A singer appears once. */
  best: ScoreEntry[]
  /** The latest runs, newest first. */
  recent: ScoreEntry[]
}

/** What one run did to the board. */
export interface Standing {
  entry: ScoreEntry
  /** This singer's place on the board now, counting from 1. */
  place: number
  /** How many singers are on the board now. */
  singers: number
  /** Nobody had a score on this song before. */
  first: boolean
  /** This run is the song's new top score. */
  record: boolean
  /** This run is the singer's own best on this song. */
  personalBest: boolean
  /** The singer's best before this run, if they had one. */
  previousOwn: number | null
  /** The top score before this run, if there was one. */
  previousTop: ScoreEntry | null
  /** The top of the board after this run. */
  board: ScoreEntry[]
}

export const BOARD_SIZE = 20
export const RECENT_SIZE = 20
/** How many places the results screen shows. */
export const BOARD_SHOWN = 5
/** A run counts toward the board once it has covered this share of the song's notes. */
export const FULL_RUN_SHARE = 0.9

/** "Mika", "mika " and "MIKA" are the same person. */
export const sameSinger = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Add one run to a song's scores. Returns the new scores and what the run achieved. */
export function recordScore(scores: SongScores | undefined, run: ScoreEntry): { scores: SongScores; standing: Standing } {
  const entry: ScoreEntry = { ...run, singer: run.singer.trim() || 'Guest', score: Math.round(Math.min(Math.max(run.score, 0), 100) * 1000) / 1000 }
  const before = scores?.best ?? []
  const previousTop = before[0] ?? null
  const own = before.find((other) => sameSinger(other.singer, entry.singer)) ?? null
  const personalBest = !own || entry.score > own.score

  // The singer keeps one line: their best. Earlier scores win ties, so a
  // record has to be beaten, not matched.
  const best = (personalBest ? [...before.filter((other) => other !== own), entry] : [...before])
    .sort((a, b) => b.score - a.score || a.at.localeCompare(b.at))
    .slice(0, BOARD_SIZE)
  const place = best.findIndex((other) => sameSinger(other.singer, entry.singer)) + 1

  return {
    scores: { plays: (scores?.plays ?? 0) + 1, best, recent: [entry, ...(scores?.recent ?? [])].slice(0, RECENT_SIZE) },
    standing: {
      entry,
      place,
      singers: best.length,
      first: !previousTop,
      record: !previousTop || entry.score > previousTop.score,
      personalBest,
      previousOwn: own?.score ?? null,
      previousTop,
      board: best.slice(0, BOARD_SHOWN),
    },
  }
}
