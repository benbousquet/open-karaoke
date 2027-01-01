/**
 * Publishing your own turn's score from your phone, under your own account.
 *
 * The computer keeps the run it just heard: a pitch trace (a line, not sound)
 * and the start ticket for it. The phone that queued the song may collect
 * that, once, and hands it to the relay itself, signed in as its own singer.
 * So the score goes to the singer's account, and the computer's owner need
 * not have one at all. Only on the internet link: on the home network nobody
 * can be signed in.
 */
import type { Send } from './api'

/** The run the computer last heard that a phone could publish. */
export interface OfferedTurn {
  id: string
  /** The queue entry it was: a phone is offered only its own. */
  entry: string
  /** What the computer scored it, to show in the question. The relay works out its own. */
  score: number
}

const KEEP_ANSWERED = 20

/** The turns this phone has already said yes or no to, so that none is asked about twice. */
export function answered(stored: string | null | undefined): string[] {
  try {
    const value: unknown = JSON.parse(stored || '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-KEEP_ANSWERED) : []
  } catch {
    return []
  }
}
export const withAnswered = (list: readonly string[], id: string): string[] => [...list.filter((other) => other !== id), id].slice(-KEEP_ANSWERED)

/** Whether to ask this phone about a turn: it is its own, it is signed in, and it has not been asked before. */
export function shouldOffer(turn: OfferedTurn | null | undefined, mine: ReadonlySet<string>, signedIn: boolean, done: readonly string[]): turn is OfferedTurn {
  return !!turn && signedIn && mine.has(turn.entry) && !done.includes(turn.id)
}

/**
 * Collect the turn from the computer and publish it under `name`.
 * @returns the score the relay gave it, or null if it could not be published
 */
export async function publishTurn(send: Send, turnId: string, name: string, request: typeof fetch = fetch): Promise<number | null> {
  try {
    const run = await send<Record<string, unknown>>('GET', `turn/${encodeURIComponent(turnId)}`)
    const response = await request('/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...run, singer: name }) })
    const answer = (await response.json()) as { score?: unknown; standing?: unknown }
    if (!response.ok || typeof answer.score !== 'number') return null
    return typeof answer.standing === 'number' ? answer.standing : answer.score
  } catch {
    return null
  }
}
