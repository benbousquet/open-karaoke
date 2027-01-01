/**
 * The three places a person can sign in with, and how each says who they are.
 *
 * All three are the standard authorisation-code flow with PKCE. All the relay
 * wants from any of them is one thing: the provider's own id for the person.
 * No email, name or picture is asked for, so none is ever received.
 *
 * A provider is "configured" once its client id and secret have been set on
 * the Worker (see cloud/README.md); until then it is simply not offered.
 */
import { base64url, idTokenSubject, jwtClaims, providerUser, type Provider } from '../../src/shared/account'

export interface ProviderEnv {
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Apple: the Services ID, the team, the key's id, and the key itself (the .p8 file's text). */
  APPLE_CLIENT_ID?: string
  APPLE_TEAM_ID?: string
  APPLE_KEY_ID?: string
  APPLE_PRIVATE_KEY?: string
  /** For testing on this machine only: other addresses for a provider, as JSON. Ignored unless every one is on 127.0.0.1 or localhost. */
  PROVIDER_ENDPOINTS?: string
}

interface Endpoints {
  authorize: string
  token: string
  /** GitHub: where to ask who the token belongs to. */
  user?: string
  /** Google and Apple: who must have issued the ID token. */
  issuers?: string[]
}

const ENDPOINTS: Record<Provider, Endpoints> = {
  github: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', user: 'https://api.github.com/user' },
  google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', issuers: ['https://accounts.google.com', 'accounts.google.com'] },
  apple: { authorize: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', issuers: ['https://appleid.apple.com'] },
}

const isLocal = (address: unknown): boolean => {
  try {
    const { protocol, hostname } = new URL(String(address))
    return protocol === 'http:' && (hostname === '127.0.0.1' || hostname === 'localhost')
  } catch {
    return false
  }
}

/** A provider's addresses: the real ones, unless a test on this machine has pointed it at a stand-in. */
function endpoints(provider: Provider, env: ProviderEnv): Endpoints {
  if (!env.PROVIDER_ENDPOINTS) return ENDPOINTS[provider]
  try {
    const given = (JSON.parse(env.PROVIDER_ENDPOINTS) as Partial<Record<Provider, Endpoints>>)[provider]
    if (!given || !isLocal(given.authorize) || !isLocal(given.token) || (given.user != null && !isLocal(given.user))) return ENDPOINTS[provider]
    return { authorize: given.authorize, token: given.token, user: given.user, issuers: Array.isArray(given.issuers) ? given.issuers.map(String) : ENDPOINTS[provider].issuers }
  } catch {
    return ENDPOINTS[provider]
  }
}

/** The client id for a provider, or null if it has not been set up. */
function clientOf(provider: Provider, env: ProviderEnv): string | null {
  if (provider === 'github') return env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? env.GITHUB_CLIENT_ID : null
  if (provider === 'google') return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? env.GOOGLE_CLIENT_ID : null
  return env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY ? env.APPLE_CLIENT_ID : null
}

export const isConfigured = (provider: Provider, env: ProviderEnv): boolean => clientOf(provider, env) != null

export interface SignIn {
  state: string
  /** The PKCE challenge sent out, and the verifier that answers it. */
  challenge: string
  verifier: string
  nonce: string
  /** This relay's own callback address for the provider. */
  redirect: string
}

/** Where to send the browser to sign in. */
export function authorizeAddress(provider: Provider, env: ProviderEnv, signIn: Pick<SignIn, 'state' | 'challenge' | 'nonce' | 'redirect'>): string {
  const address = new URL(endpoints(provider, env).authorize)
  const params = address.searchParams
  params.set('client_id', clientOf(provider, env) ?? '')
  params.set('redirect_uri', signIn.redirect)
  params.set('response_type', 'code')
  params.set('state', signIn.state)
  params.set('code_challenge', signIn.challenge)
  params.set('code_challenge_method', 'S256')
  // Google and Apple speak OpenID Connect: "openid" alone gets an id and nothing more.
  // GitHub is asked for no scope at all, which allows reading the public profile only.
  if (provider === 'google') params.set('scope', 'openid')
  if (provider !== 'github') params.set('nonce', signIn.nonce)
  // Apple answers with a form post when a scope is asked for; none is, so it can answer in the address like the others.
  if (provider === 'apple') params.set('response_mode', 'query')
  return address.href
}

const WITHIN = 8000
/** A Worker sends no User-Agent of its own, and GitHub refuses requests without one. */
const AGENT = 'open-karaoke-relay'

async function askJson(address: string, init: RequestInit): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(address, { ...init, signal: AbortSignal.timeout(WITHIN) })
    if (!response.ok) return null
    const value: unknown = await response.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Finish a sign-in: swap the provider's code for its word on who signed in.
 * @returns the provider's id for the person, or null if the provider would not say
 */
export async function identify(provider: Provider, env: ProviderEnv, code: string, signIn: Pick<SignIn, 'verifier' | 'nonce' | 'redirect'>, now = Date.now()): Promise<string | null> {
  const client = clientOf(provider, env)
  if (!client) return null
  const at = endpoints(provider, env)
  const secret = provider === 'github' ? env.GITHUB_CLIENT_SECRET! : provider === 'google' ? env.GOOGLE_CLIENT_SECRET! : await appleSecret(env, client, now)
  if (!secret) return null
  const form = new URLSearchParams({ client_id: client, client_secret: secret, code, code_verifier: signIn.verifier, redirect_uri: signIn.redirect, grant_type: 'authorization_code' })
  const token = await askJson(at.token, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': AGENT }, body: form.toString() })
  if (!token) return null

  if (provider === 'github') {
    if (typeof token.access_token !== 'string' || !at.user) return null
    const user = await askJson(at.user, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token.access_token}`, 'User-Agent': AGENT } })
    return providerUser(user?.id)
  }
  return idTokenSubject(jwtClaims(token.id_token), { issuers: at.issuers ?? [], audience: client, nonce: signIn.nonce, now })
}

/**
 * Apple has no fixed client secret: it is a short-lived token signed with the
 * key from the developer account (ES256), made afresh for each sign-in.
 */
async function appleSecret(env: ProviderEnv, client: string, now: number): Promise<string | null> {
  try {
    const pem = (env.APPLE_PRIVATE_KEY ?? '').replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
    const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (char) => char.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    const part = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)))
    const seconds = Math.floor(now / 1000)
    const unsigned = `${part({ alg: 'ES256', kid: env.APPLE_KEY_ID })}.${part({ iss: env.APPLE_TEAM_ID, iat: seconds, exp: seconds + 300, aud: 'https://appleid.apple.com', sub: client })}`
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned))
    return `${unsigned}.${base64url(new Uint8Array(signature))}`
  } catch {
    return null
  }
}
