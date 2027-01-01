/**
 * A performance: one time a song was sung through to its results, and the
 * recording of the singer's voice (the "cover") when there is one.
 *
 * Everything here is kept on this computer only. The record is a line in
 * `performances.json`; the voice is a sound file beside it, never inside the
 * song's own `.uta` file.
 */

import type { PolishSettings } from './polish'
import type { ScoringChoice } from './scoring'

/** The singer's voice as recorded, and what is needed to line it up with the music again. */
export interface CoverAudio {
  /** The sound file's name inside the covers folder. */
  file: string
  /** Its size on disk, in bytes. */
  bytes: number
  /** How long it is, in seconds. */
  seconds: number
  sampleRate: number
  /** Where in the song's recording its first sample was captured, in seconds. */
  songStart: number
  /** How long sound took to leave the computer while it was made, in milliseconds. */
  outputLatencyMs: number
  /** Whether the microphone delay was being learned from singing then (automatic mic timing). */
  delayLearned: boolean
  /**
   * The polished copy, when one has been made: a second sound file beside the
   * recording, the same length and timing, and how it was made. The recording
   * itself (`file`) is never changed, so the polish can always be undone.
   */
  polished?: PolishedAudio
}

export interface PolishedAudio {
  file: string
  bytes: number
  settings: PolishSettings
}

/** Which of a cover's two sounds: the recording as it was made, or the polished copy. */
export type CoverSound = 'original' | 'polished'

export interface Performance {
  id: string
  songId: string
  /** Copied from the song, so the line still reads right after the song is deleted. */
  title: string
  artist: string
  singer: string
  /** When it was sung (ISO date). */
  at: string
  /** 0-100; null when scoring was off. */
  score: number | null
  mode: ScoringChoice
  /** The key it was sung in, in semitones from the original. */
  key: number
  /** The microphone delay in use, in milliseconds. */
  micDelayMs: number
  /** What heard the singing. A phone sends pitch only, so such a run has no cover. */
  mic: 'computer' | 'phone'
  /** Whether the song was sung once through, without stopping early or jumping about. */
  full: boolean
  cover: CoverAudio | null
}

/** What the singing screen knows when a song ends; the main process adds the id and stores the sound. */
export type PerformanceDraft = Omit<Performance, 'id' | 'cover'> & {
  cover: Omit<CoverAudio, 'file' | 'bytes'> | null
}

const MODES: ScoringChoice[] = ['easy', 'hard', 'off']
const text = (value: unknown, limit: number): string => (typeof value === 'string' ? value : '').trim().slice(0, limit)
const number = (value: unknown, low: number, high: number, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, low), high) : fallback)

/**
 * Check a draft that arrived from the window and put it in order. Returns null
 * for one that names no song. Nothing in it is trusted as it stands: numbers
 * are brought into range and text is cut to length.
 */
export function cleanDraft(draft: unknown, now = new Date()): PerformanceDraft | null {
  if (!draft || typeof draft !== 'object') return null
  const raw = draft as Record<string, unknown>
  const songId = text(raw.songId, 64)
  if (!/^[\w-]+$/.test(songId)) return null
  const mode = MODES.find((known) => known === raw.mode) ?? 'off'
  const score = mode === 'off' || typeof raw.score !== 'number' || !Number.isFinite(raw.score) ? null : Math.round(Math.min(Math.max(raw.score, 0), 100) * 1000) / 1000
  const at = typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at)) ? new Date(raw.at).toISOString() : now.toISOString()
  const sound = raw.cover && typeof raw.cover === 'object' ? (raw.cover as Record<string, unknown>) : null
  const mic = raw.mic === 'phone' ? 'phone' : 'computer'
  return {
    songId,
    title: text(raw.title, 200) || 'Untitled',
    artist: text(raw.artist, 200),
    singer: text(raw.singer, 24) || 'Guest',
    at,
    score,
    mode,
    key: Math.round(number(raw.key, -12, 12)),
    micDelayMs: Math.round(number(raw.micDelayMs, 0, 2000)),
    mic,
    full: raw.full === true,
    cover:
      sound && mic === 'computer'
        ? {
            seconds: number(sound.seconds, 0, 3600),
            sampleRate: Math.round(number(sound.sampleRate, 8000, 192000, 48000)),
            songStart: number(sound.songStart, 0, 36000),
            outputLatencyMs: Math.round(number(sound.outputLatencyMs, 0, 2000)),
            delayLearned: sound.delayLearned === true,
          }
        : null,
  }
}

/** The music a cover was sung to, as addresses on the app's own local server. */
export interface CoverMusic {
  /** The backing track in the key the cover was sung in. */
  backing: string
  /** The original singer's voice, separated from the music; null for a song without one. */
  vocals: string | null
  /** The part of the recording that is the song, when that is not all of it. */
  span: { start: number; end: number } | null
}

/** What happened when the user was asked where to save a cover. */
export type CoverSaved = { status: 'cancelled' } | { status: 'saved'; file: string }

/** A recording shorter or quieter than this is not a cover of anything. */
export const MIN_COVER_SECONDS = 5
export const MIN_COVER_PEAK = 0.01

/** Whether a recording is worth keeping: long enough, and not silence. */
export function worthKeeping(seconds: number, peak: number): boolean {
  return seconds >= MIN_COVER_SECONDS && peak >= MIN_COVER_PEAK
}

export interface HistoryFilter {
  /** Words looked for in the song, the artist and the singer. */
  query?: string
  /** Only performances that have a cover. */
  coversOnly?: boolean
}

const fold = (value: string): string => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** The performances to show, newest first. Every word of the query has to be found somewhere in the line. */
export function listHistory(performances: readonly Performance[], filter: HistoryFilter = {}): Performance[] {
  const words = fold(filter.query ?? '').split(/\s+/).filter(Boolean)
  return performances
    .filter((each) => !filter.coversOnly || each.cover != null)
    .filter((each) => {
      if (words.length === 0) return true
      const line = fold(`${each.title} ${each.artist} ${each.singer}`)
      return words.every((word) => line.includes(word))
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** How many performances there are, how many have a cover, and how much room the covers take. */
export function historyTotals(performances: readonly Performance[]): { count: number; covers: number; bytes: number } {
  let covers = 0
  let bytes = 0
  for (const each of performances) {
    if (!each.cover) continue
    covers += 1
    bytes += each.cover.bytes + (each.cover.polished?.bytes ?? 0)
  }
  return { count: performances.length, covers, bytes }
}

/** The same list with one performance's cover taken away. */
export function withoutCover(performances: readonly Performance[], id: string): Performance[] {
  return performances.map((each) => (each.id === id ? { ...each, cover: null } : each))
}

/** The same list with one performance's polished copy taken away; the recording stays. */
export function withoutPolish(performances: readonly Performance[], id: string): Performance[] {
  return performances.map((each) => {
    if (each.id !== id || !each.cover?.polished) return each
    const { polished: _gone, ...cover } = each.cover
    return { ...each, cover }
  })
}

/** A polished copy must be as long as the recording it was made from, to within this, or it would not line up with the music. */
export const POLISH_LENGTH_SLACK_SECONDS = 0.05

/** A size in words: "640 KB", "12.4 MB", "1.2 GB". */
export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return '0 MB'
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e8 ? 1 : 0)} MB`
  return `${(bytes / 1e9).toFixed(1)} GB`
}

/** A name for a saved cover: the singer, the song, and the day, with nothing a file system refuses. */
export function exportName(performance: Pick<Performance, 'singer' | 'title' | 'at'>, withMusic: boolean): string {
  const safe = (value: string): string => value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  // The day as this computer's clock had it, not as Greenwich did.
  const sung = new Date(performance.at)
  const day = Number.isNaN(sung.getTime()) ? '' : `${sung.getFullYear()}-${String(sung.getMonth() + 1).padStart(2, '0')}-${String(sung.getDate()).padStart(2, '0')}`
  const name = [safe(performance.singer), safe(performance.title)].filter(Boolean).join(' - ') || 'Cover'
  return `${name} (${withMusic ? 'cover' : 'vocals'}, ${day})`
}
