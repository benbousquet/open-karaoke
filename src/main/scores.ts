/**
 * Public scores, from the app's side: the start ticket, the run that was
 * just sung, publishing it, and reading boards and replays.
 *
 * Nothing here happens by itself. A ticket is asked for only when the user has
 * switched Public scores on (and never while Open Karaoke cloud is off); a run
 * is published only when its singer says so. What is published is a pitch
 * trace, a name, the key and mode: no audio. The relay works the score out
 * itself from the trace.
 */
import { randomBytes } from 'node:crypto'
import { isChartId } from '@shared/chartShare'
import { parseBoard, parseReplay, type Board, type Replay, type Submission } from '@shared/publicScore'
import type { ScoringMode } from '@shared/scoring'
import { parseTrace, type Trace } from '@shared/trace'
import { TOKEN } from '@shared/account'
import { cloudAllowed } from './cloud'
import { RELAY } from './relay'

const WITHIN = 15_000

/** A start ticket for a song about to be sung against `chartId`, or null if none could be had. Names the chart, and nobody. */
export async function startTicket(chartId: string, base = RELAY): Promise<string | null> {
  if (!cloudAllowed() || !isChartId(chartId)) return null
  try {
    const response = await fetch(`${base}/tickets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chartId }), signal: AbortSignal.timeout(WITHIN) })
    const { ticket } = (await response.json()) as { ticket?: unknown }
    return response.ok && typeof ticket === 'string' && TOKEN.test(ticket) ? ticket : null
  } catch {
    return null
  }
}

export type PublishRefusal = 'cloud off' | 'signed out' | 'too many' | 'ticket' | 'not sung' | 'not accepted' | 'unreachable'
export type Published = { ok: true; score: number; best: boolean; standing?: number } | { ok: false; why: PublishRefusal }

/** Publish a run. @param authorization the signed-in account's header (see Account.authorization) */
export async function publishScore(submission: Submission, authorization: string | null, base = RELAY): Promise<Published> {
  if (!cloudAllowed()) return { ok: false, why: 'cloud off' }
  if (!authorization) return { ok: false, why: 'signed out' }
  try {
    const response = await fetch(`${base}/scores`, { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(submission), signal: AbortSignal.timeout(WITHIN) })
    const answer = (await response.json().catch(() => ({}))) as { score?: unknown; best?: unknown; standing?: unknown; why?: unknown }
    if (response.ok && typeof answer.score === 'number') return { ok: true, score: answer.score, best: answer.best !== false, ...(typeof answer.standing === 'number' ? { standing: answer.standing } : {}) }
    return { ok: false, why: response.status === 401 ? 'signed out' : response.status === 429 ? 'too many' : answer.why === 'ticket' ? 'ticket' : answer.why === 'not sung' || answer.why === 'silent' ? 'not sung' : 'not accepted' }
  } catch {
    return { ok: false, why: 'unreachable' }
  }
}

async function read(path: string, base: string): Promise<unknown> {
  if (!cloudAllowed()) return null
  try {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(WITHIN) })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

/** A video's public board, for the chart given (or the one most sung). Null if it could not be read. Needs no account. */
export async function fetchBoard(videoId: string, chartId: string | null, base = RELAY): Promise<Board | null> {
  const answer = await read(`/scores/${videoId}${chartId && isChartId(chartId) ? `?chart=${chartId}` : ''}`, base)
  return answer ? parseBoard(answer) : null
}

/** One score's replay, or null. Needs no account. */
export async function fetchReplay(scoreId: string, base = RELAY): Promise<Replay | null> {
  return isChartId(scoreId) ? parseReplay(await read(`/scores/replay/${scoreId}`, base)) : null
}

/** A run that was sung through and could be published, until the next few replace it. */
export interface Turn {
  id: string
  songId: string
  /** The queue entry it was, and the phone that queued it ('' for the computer). */
  entry: string
  owner: string
  singer: string
  chartId: string
  ticket: string
  key: number
  mode: ScoringMode
  trace: Trace
  /** What the app itself scored it. Shown to the singer; never sent. */
  score: number
  /** Set once it has been published, or handed to the phone that owns it. */
  spent: boolean
}

const KEEP_TURNS = 8

/**
 * The tickets of songs being sung, and the runs just finished.
 * All of it lives in memory and is gone when the app closes.
 */
export class Turns {
  /** The ticket for the song on stage now, by song. */
  private starting = new Map<string, Promise<{ chartId: string; ticket: string } | null>>()
  private finished: Turn[] = []

  /**
   * A song starts (or starts again): ask for its ticket, if public scores are
   * on and the song is using a shared chart.
   */
  begin(songId: string, chartId: string | null, wanted: boolean, ticket: (chartId: string) => Promise<string | null> = startTicket): void {
    this.starting.clear()
    if (!wanted || !chartId) return
    this.starting.set(songId, ticket(chartId).then((got) => (got ? { chartId, ticket: got } : null)))
  }

  /**
   * A song was sung through. Keeps the run if it has a ticket, so that it can be published.
   * @returns the turn, or null if this run cannot be published (no ticket, or no trace)
   */
  async finish(run: { songId: string; entry: string; owner: string; singer: string; key: number; mode: ScoringMode; trace: unknown; score: number }): Promise<Turn | null> {
    const started = await (this.starting.get(run.songId) ?? null)
    // A ticket vouches for one run: the next one needs its own.
    this.starting.delete(run.songId)
    const trace = parseTrace(run.trace)
    if (!started || !trace) return null
    const turn: Turn = { id: randomBytes(9).toString('base64url'), songId: run.songId, entry: run.entry, owner: run.owner, singer: run.singer, chartId: started.chartId, ticket: started.ticket, key: run.key, mode: run.mode, trace, score: run.score, spent: false }
    this.finished = [...this.finished, turn].slice(-KEEP_TURNS)
    return turn
  }

  get(id: string): Turn | null {
    return this.finished.find((turn) => turn.id === id) ?? null
  }

  /** The latest run, if it can still be published. */
  get latest(): Turn | null {
    const last = this.finished.at(-1)
    return last && !last.spent ? last : null
  }

  /** What is sent to publish a turn under `singer`. Marks it spent: a ticket works once. */
  submission(turn: Turn, singer: string): Submission {
    turn.spent = true
    return { ticket: turn.ticket, chartId: turn.chartId, key: turn.key, mode: turn.mode, singer, trace: turn.trace }
  }
}
