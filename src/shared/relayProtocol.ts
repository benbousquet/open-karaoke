/**
 * What the relay and the app say to each other.
 *
 * The app (the "host") keeps one WebSocket open to the relay. A phone talks
 * plain HTTP to the relay. The relay turns each phone request into a message
 * to the host, and the host's answer back into an HTTP response. The relay
 * understands none of it: it only carries.
 *
 * This file is shared by the relay (cloud/src/index.ts) and the app (src/main/relay.ts).
 */

/** The kinds of request the remote makes. */
export const METHODS = ['GET', 'POST', 'DELETE'] as const
export type Method = (typeof METHODS)[number]

/** Relay to host. */
export type ToHost =
  /** An ordinary request: answer it with one `res`. */
  | { t: 'req'; id: string; method: Method; path: string; client: string; language: string; body: string | null }
  /** A phone opened its live connection: answer with `chunk`s, and `end` when it is over. */
  | { t: 'open'; id: string; path: string; language: string }
  /** The phone went away: stop sending for this one. */
  | { t: 'close'; id: string }

/** Host to relay. */
export type ToRelay =
  | { t: 'res'; id: string; status: number; type: string; cache: string | null; body: string; base64: boolean }
  | { t: 'chunk'; id: string; data: string }
  | { t: 'end'; id: string }

/** A party's code: what is in the QR code, and all a phone needs to join. */
export const CODE = /^[a-z2-7]{12}$/

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
/**
 * The code that belongs to a secret: twelve letters taken from the SHA-256 of
 * the secret. Only the holder of the secret can answer for its code, for ever,
 * with nothing kept anywhere to say so; and a code cannot be claimed by
 * anyone else once a party is over.
 */
export const codeFromDigest = (digest: Uint8Array): string => [...digest.slice(0, 12)].map((byte) => BASE32[byte % 32]).join('')
/** The host's own secret for its code: nobody else may answer for that party. */
export const SECRET = /^[A-Za-z0-9_-]{32,64}$/

/** The largest request a phone may send, and the largest answer the host may give, in bytes. */
export const MAX_REQUEST = 32 * 1024
export const MAX_RESPONSE = 3 * 1024 * 1024
/** How long a phone's request waits for the host, in milliseconds. */
export const ANSWER_WITHIN = 20_000
/** How many phones may hold a live connection to one party. */
export const MAX_PHONES = 60

/**
 * The paths the relay passes to the host, as the host's own server knows them, or null.
 * `/api/<code>/…` are the remote's requests, `/cover/<id>` a song's picture.
 * Nothing else on the host can be reached through the relay; the remote's page
 * itself is the relay's own copy, never the host's.
 */
export function hostPath(pathname: string, search: string, code: string, token: string): string | null {
  if (pathname.startsWith(`/api/${code}/`)) {
    const rest = pathname.slice(`/api/${code}/`.length)
    // A route, then perhaps the id of a queue entry, then perhaps what to do to it.
    return /^[a-z]+(\/[A-Za-z0-9_-]{1,64}(\/[a-z]+)?)?$/.test(rest) ? `/api/${token}/${rest}${search}` : null
  }
  const cover = /^\/cover\/([A-Za-z0-9_-]{1,64})$/.exec(pathname)
  return cover ? `/cover/${cover[1]}` : null
}
