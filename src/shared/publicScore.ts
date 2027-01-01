/**
 * Public scores: what is sent to publish one, and the rules both sides keep.
 *
 * A published score is a pitch trace (./trace.ts), the name to show beside
 * it, the key and mode it was sung in, and which chart it was sung against.
 * No audio. The relay works the score out itself from the trace; the number
 * the app showed is never sent.
 *
 * A start ticket is asked for as the song begins and handed back with the
 * trace. It shows that the song's length really passed between the two, so a
 * score cannot be made faster than a song can be sung.
 *
 * Shared by the relay (cloud/src/scores.ts), the app (src/main/scores.ts) and
 * the phone remote.
 */
import { cleanNickname, TOKEN, type Limit } from './account'
import { isChartId } from './chartShare'
import { SCORING_MODES, type ScoringMode } from './scoring'
import { parseTrace, secondsOf, readings, type Trace } from './trace'

/** The furthest a song's key can be moved, in semitones (as MAX_KEY_SHIFT in ./types). */
const MOST_KEY = 6
/** The largest submission the relay reads, in bytes: half an hour of trace is about a quarter of a megabyte. */
export const MAX_SUBMISSION_BYTES = 300_000
/** A ticket is good for the length of the song plus this long, in seconds: time to read the result and decide. */
export const TICKET_SPARE = 3600
/** How many places a board shows. */
export const BOARD_PLACES = 50

export const SCORE_LIMITS = {
  /** Asking for a start ticket, per network address: nobody is signed in when a song starts. */
  ticket: { name: 'ticket', max: 60, seconds: 3600 },
  /** Publishing a score, per account. */
  publish: { name: 'score', max: 30, seconds: 3600 },
} as const satisfies Record<string, Limit>

export interface Submission {
  /** The start ticket the relay gave when the song began. */
  ticket: string
  /** The shared chart the song was sung against. */
  chartId: string
  /** Semitones the song was moved by. */
  key: number
  mode: ScoringMode
  /** The name to show on the board. */
  singer: string
  trace: Trace
}

/** A submission from somewhere else, checked piece by piece; null if anything about it is off. */
export function parseSubmission(value: unknown): Submission | null {
  const raw = value as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object') return null
  const trace = parseTrace(raw.trace)
  const singer = cleanNickname(raw.singer)
  const mode = SCORING_MODES.find((known) => known === raw.mode)
  if (!trace || !singer || !mode) return null
  if (typeof raw.ticket !== 'string' || !TOKEN.test(raw.ticket) || !isChartId(raw.chartId)) return null
  if (typeof raw.key !== 'number' || !Number.isInteger(raw.key) || Math.abs(raw.key) > MOST_KEY) return null
  return { ticket: raw.ticket, chartId: raw.chartId, key: raw.key, mode, singer, trace }
}

export type TicketProblem = 'too soon' | 'too late'

/**
 * Whether a ticket issued at `issuedAt` can vouch for a trace handed in at `now` (both in milliseconds).
 * The singing the trace covers must fit between the two: it cannot have taken less time than it lasts.
 * A couple of seconds are allowed for clocks and the trip.
 */
export function ticketProblem(issuedAt: number, now: number, trace: Trace): TicketProblem | null {
  const sung = secondsOf(readings(trace)?.length ?? 0)
  const waited = (now - issuedAt) / 1000
  if (waited < sung - 2) return 'too soon'
  return waited > sung + TICKET_SPARE ? 'too late' : null
}

/** One place on a board. */
export interface BoardEntry {
  /** The score's id: what its replay is asked for by. */
  id: string
  singer: string
  /** 0 to 100, as the relay worked it out. */
  score: number
  mode: ScoringMode
  key: number
  /** When it was published, as an ISO date and time. */
  at: string
}

/** A video's board: the chart it is for, and its places, best first. */
export interface Board {
  chart: { id: string; version: number } | null
  entries: BoardEntry[]
}

/** What a replay needs: the score, the singer's line, and the notes it was sung against (in the singer's key). */
export interface Replay {
  entry: BoardEntry
  chart: { id: string; version: number; videoId: string }
  /** The chart's notes as [start, length, MIDI pitch], not yet moved to the singer's key. */
  notes: [number, number, number][]
  trace: Trace
}

const isEntry = (value: unknown): value is BoardEntry => {
  const entry = value as BoardEntry | null
  return !!entry && isChartId(entry.id) && typeof entry.singer === 'string' && typeof entry.score === 'number' && entry.score >= 0 && entry.score <= 100 && SCORING_MODES.includes(entry.mode) && Number.isInteger(entry.key) && typeof entry.at === 'string'
}

/** A board as the relay sent it, checked; an empty one if it is not a board. */
export function parseBoard(value: unknown): Board {
  const raw = value as { chart?: { id?: unknown; version?: unknown } | null; entries?: unknown } | null
  const chart = raw?.chart && isChartId(raw.chart.id) && typeof raw.chart.version === 'number' ? { id: raw.chart.id, version: raw.chart.version } : null
  const entries = Array.isArray(raw?.entries) ? raw.entries.filter(isEntry).slice(0, BOARD_PLACES).map((entry) => ({ id: entry.id, singer: entry.singer.slice(0, 40), score: entry.score, mode: entry.mode, key: entry.key, at: entry.at })) : []
  return { chart, entries }
}

/** A replay as the relay sent it, checked; null if it is not one. */
export function parseReplay(value: unknown): Replay | null {
  const raw = value as Partial<Replay> | null
  const trace = parseTrace(raw?.trace)
  if (!raw || !trace || !isEntry(raw.entry) || !raw.chart || !isChartId(raw.chart.id) || typeof raw.chart.version !== 'number' || typeof raw.chart.videoId !== 'string') return null
  if (!Array.isArray(raw.notes) || raw.notes.length > 30_000) return null
  const notes: Replay['notes'] = []
  for (const note of raw.notes) {
    if (!Array.isArray(note) || note.length !== 3 || !note.every((part) => typeof part === 'number' && Number.isFinite(part))) return null
    notes.push([note[0], note[1], note[2]])
  }
  const { entry } = raw
  return { entry: { id: entry.id, singer: entry.singer.slice(0, 40), score: entry.score, mode: entry.mode, key: entry.key, at: entry.at }, chart: { id: raw.chart.id, version: raw.chart.version, videoId: raw.chart.videoId }, notes, trace }
}
