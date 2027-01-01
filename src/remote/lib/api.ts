/**
 * Talking to the computer.
 *
 * The page's address is /r/<token>, and the same token unlocks the API at
 * /api/<token>/... Every address here is relative to wherever the page was
 * loaded from, because through the cloud relay that is not the computer itself.
 */
import type { Recommendation } from '@shared/recommend'
import type { AppState, LibrarySong, SearchResult } from '@shared/types'

/** What the computer tells phones: the line-up and the controls, not the whole library. */
export type PhoneState = Pick<AppState, 'queue' | 'nowPlaying' | 'jobs' | 'stage' | 'mics' | 'micIds' | 'scoring'> & {
  /** The same remote over https, which phones need before they will lend their microphone. */
  secureUrl: string | null
  songCount: number
  scoreCount: number
  /** The run the computer last heard that a phone could publish as a public score, if any. */
  turn?: import('./publish').OfferedTurn | null
}

export const EMPTY_STATE: PhoneState = {
  queue: [],
  nowPlaying: null,
  jobs: [],
  stage: { phase: 'idle', music: 1, guide: 0, key: 0, time: 0, duration: 0 },
  mics: [],
  micIds: [],
  scoring: 'easy',
  secureUrl: null,
  songCount: 0,
  scoreCount: 0,
}

/** What each request answers with. */
export interface Answers {
  library: { songs: LibrarySong[] }
  search: { results: SearchResult[] }
  recommended: { rows: Recommendation[] }
  key: { key?: number }
  queue: { id: string }
  direct: { sdp?: string }
}

/** The token in the page's own address: /r/<token>. */
export const tokenFrom = (pathname: string): string => pathname.split('/')[2] ?? ''

/** The address of one API route. */
export const apiPath = (token: string, route: string): string => `/api/${token}/${route}`

/**
 * The address of the live connection. A browser cannot put headers on one, so
 * the phone's id and its singer's name travel in the address instead.
 */
export function eventsPath(token: string, client: string, name: string): string {
  return `${apiPath(token, 'events')}?client=${encodeURIComponent(client)}&name=${encodeURIComponent(name)}`
}

/** The picture of a song in the library. */
export const coverPath = (songId: string): string => `/cover/${songId}`

/** The picture YouTube keeps for a video. */
export const thumbnailUrl = (videoId: string): string => `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`

export type Send = <T = Record<string, unknown>>(method: 'GET' | 'POST' | 'DELETE', route: string, body?: unknown) => Promise<T>

/**
 * A `send` for this phone. Every request says which phone it is from
 * (X-Client): the computer refuses one that does not.
 * `fallbackError` is what to say when the computer gave no reason.
 */
export function createSend(token: string, client: string, fallbackError: () => string, request: typeof fetch = fetch): Send {
  return async <T>(method: string, route: string, body?: unknown): Promise<T> => {
    const response = await request(apiPath(token, route), {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Client': client },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = (await response.json().catch(() => ({}))) as { error?: string }
    if (!response.ok) throw new Error(data.error || fallbackError())
    return data as T
  }
}

/** The words of an error, whatever was thrown. */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * An address the computer sent, if it is a real https address; otherwise null.
 * Only such an address is ever made into a link: anything else (a
 * `javascript:` address, say) would run as script when tapped.
 */
export function httpsAddress(value: string | null | undefined): string | null {
  try {
    const address = new URL(value ?? '')
    return address.protocol === 'https:' ? address.href : null
  } catch {
    return null
  }
}
