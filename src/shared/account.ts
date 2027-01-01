/**
 * Accounts: the parts the relay, the app and the phone remote all agree on.
 *
 * An account is a sign-in with GitHub, Google or Apple, and holds four things:
 * which provider, that provider's id for the person, a nickname, and the day
 * it was made. No email, no real name, no picture.
 *
 * Nothing here touches a network or a database, so all of it can be tested
 * (account.test.ts). The relay's side is in cloud/src/accounts.ts, the app's
 * in src/main/account.ts.
 */

export const PROVIDERS = ['github', 'google', 'apple'] as const
export type Provider = (typeof PROVIDERS)[number]
export const isProvider = (value: unknown): value is Provider => PROVIDERS.includes(value as Provider)

/** What the app and the remote are told about the signed-in account. */
export interface AccountInfo {
  id: string
  provider: Provider
  nickname: string
  /** The day the account was made, as an ISO date. */
  createdAt: string
}

/** How long a session lasts, and how long the short-lived steps of signing in may take, in seconds. */
export const SESSION_SECONDS = 180 * 24 * 3600
export const SIGN_IN_SECONDS = 10 * 60
export const HANDOFF_SECONDS = 2 * 60

/** The cookie a signed-in phone carries. `__Host-` ties it to this exact address, over https, for every path. */
export const SESSION_COOKIE = '__Host-session'
/** The cookie that ties a sign-in to the browser that started it. */
export const SIGN_IN_COOKIE = '__Host-signin'

// ---- small encodings

export function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
}

/** A random secret of `bytes` bytes, safe to put in an address or a cookie. */
export const randomToken = (bytes = 32): string => base64url(crypto.getRandomValues(new Uint8Array(bytes)))

/** What a random token looks like: anything else is refused before it is looked up. */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** SHA-256 of `text`, in hex. Secrets are kept only in this form. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The PKCE challenge for a verifier (RFC 7636, S256). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}
export const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

/** Whether two strings are the same, taking the same time whether or not they are. */
export function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return difference === 0
}

// ---- nicknames

export const NICKNAME_LENGTH = 24
/** Control characters, and the invisible marks that reorder or hide text. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff9-\ufffb]/g

/**
 * A nickname as it is kept: what was typed, less anything invisible, with
 * runs of spaces made one, cut to length. Null if nothing is left.
 */
export function cleanNickname(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const cleaned = Array.from(value.normalize('NFC').replace(UNSEEN, '').replace(/\s+/g, ' ').trim()).slice(0, NICKNAME_LENGTH).join('').trim()
  return cleaned || null
}

/** The nickname a new account starts with. Nothing from the provider's profile is used. */
export const startingNickname = (random: number = Math.random()): string => `Singer ${1000 + Math.floor(random * 9000)}`

// ---- cookies

/** One cookie's value from a Cookie header, or null. */
export function cookie(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

/** A Set-Cookie line for a cookie only this address reads, never scripts. `seconds` 0 removes it. */
export const setCookie = (name: string, value: string, seconds: number): string => `${name}=${seconds > 0 ? value : ''}; Path=/; Max-Age=${Math.max(0, Math.floor(seconds))}; Secure; HttpOnly; SameSite=Lax`

// ---- where a sign-in returns to

/**
 * Where a finished sign-in may send the browser.
 *
 * The desktop app listens on this computer alone (127.0.0.1) at a port it
 * chose, and gives a challenge only it can answer. A phone goes back to the
 * party it came from. Nothing else: the relay never redirects to an address it
 * was simply handed.
 */
export type SignInTarget =
  /** `state` is the app's own mark on this sign-in, handed back with the code so the app can tell its own return from anything else that knocks. */
  | { kind: 'app'; port: number; challenge: string; state: string }
  | { kind: 'phone'; party: string }

const PARTY = /^[a-z2-7]{12}$/

export function signInTarget(params: URLSearchParams): SignInTarget | null {
  const party = params.get('party')
  if (party != null) return PARTY.test(party) && !params.has('port') ? { kind: 'phone', party } : null
  const port = Number(params.get('port'))
  const challenge = params.get('challenge') ?? ''
  const state = params.get('state') ?? ''
  if (!/^\d{4,5}$/.test(params.get('port') ?? '') || port < 1024 || port > 65535 || !CHALLENGE.test(challenge) || !TOKEN.test(state)) return null
  return { kind: 'app', port, challenge, state }
}

/** The address the browser is sent to once sign-in is over. `code` is the one-time code for the app. */
export const returnAddress = (target: SignInTarget, code: string): string => (target.kind === 'app' ? `http://127.0.0.1:${target.port}/signed-in?state=${target.state}&code=${code}` : `/r/${target.party}`)

// ---- what a provider says about who signed in

/** The middle part of a JWT, decoded; null if it is not one. The signature is not checked here. */
export function jwtClaims(token: unknown): Record<string, unknown> | null {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const claims: unknown = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1])))
    return claims && typeof claims === 'object' && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * The person an ID token names, or null if the token is not for us.
 *
 * The token came straight from the provider's own token address over TLS, in
 * answer to our own request, which is what vouches for it (OpenID Connect Core
 * 3.1.3.7 allows that in place of checking the signature). What is checked
 * here is that it was made by that provider, for this app, for this sign-in,
 * and has not run out.
 */
export function idTokenSubject(claims: Record<string, unknown> | null, expect: { issuers: readonly string[]; audience: string; nonce: string; now: number }): string | null {
  if (!claims) return null
  const { iss, aud, exp, sub, nonce } = claims
  if (typeof iss !== 'string' || !expect.issuers.includes(iss)) return null
  if (!(aud === expect.audience || (Array.isArray(aud) && aud.length === 1 && aud[0] === expect.audience))) return null
  if (typeof exp !== 'number' || exp * 1000 <= expect.now) return null
  if (typeof nonce !== 'string' || !sameSecret(nonce, expect.nonce)) return null
  return providerUser(sub)
}

/** A provider's id for a person, as kept: a short plain string, or null. */
export function providerUser(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  return typeof id === 'string' && /^[\x21-\x7e]{1,255}$/.test(id) ? id : null
}

// ---- rate limits

export interface Limit {
  /** What is being limited, e.g. `signin`. */
  name: string
  /** At most this many… */
  max: number
  /** …in this many seconds. */
  seconds: number
}

/** Every write is limited, per account where there is one and per network address where there is not. */
export const LIMITS = {
  /** Starting or finishing a sign-in, per network address. Each sign-in counts twice, and a whole party can share one address. */
  signIn: { name: 'signin', max: 40, seconds: 600 },
  /** Swapping the app's one-time code for a session, per network address. */
  exchange: { name: 'exchange', max: 20, seconds: 600 },
  /** Changing a nickname: per account. */
  account: { name: 'account', max: 30, seconds: 3600 },
  /**
   * Deleting the account: per account, counted apart from nickname changes so
   * that nothing else done with a session can use up the owner's chance to delete.
   * Signing out is not limited at all: it only ever removes the session that asks.
   */
  remove: { name: 'remove', max: 5, seconds: 3600 },
} as const satisfies Record<string, Limit>

/**
 * What a network address is counted as. An IPv4 address is itself. An IPv6
 * address is its first 64 bits: one home or phone is handed that whole range,
 * so counting each address in it apart would be no limit at all.
 */
export function networkOf(address: string): string {
  if (!address.includes(':')) return address
  const [head, tail = ''] = address.toLowerCase().split('%')[0].split('::')
  const front = head ? head.split(':') : []
  const back = tail ? tail.split(':') : []
  const groups = address.includes('::') ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back] : front
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

/** The window `now` (milliseconds) falls in, and when that window ends (seconds since 1970). */
export function limitWindow(limit: Limit, now: number): { start: number; end: number } {
  const start = Math.floor(now / 1000 / limit.seconds) * limit.seconds
  return { start, end: start + limit.seconds }
}
