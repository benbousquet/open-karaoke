/**
 * A stand-in for GitHub, Google and Apple, for trying sign-in on this machine
 * with no real credentials. It "signs in" whoever asks, at once, as the person
 * it was last told to (`signInAs`), and checks the relay did its part properly:
 * PKCE, the client secret, the exact callback address, and no more scope than an id.
 */
import { generateKeyPairSync } from 'node:crypto'
import { base64url, fromBase64url, pkceChallenge, randomToken } from '../../src/shared/account'
import { freePort } from './harness'

export interface StandIn {
  /** Its own address. */
  origin: string
  /** Settings for the relay that point it here: test client ids and secrets, and the stand-in's addresses. */
  vars: Record<string, string>
  /** Who signs in next: the provider's id for them. */
  signInAs(user: string): void
}

export async function startStandIn(): Promise<StandIn> {
  const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const applePublic = await crypto.subtle.importKey('spki', apple.publicKey.export({ type: 'spki', format: 'der' }), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const CLIENT = { github: 'gh-client', google: 'google-client', apple: 'apple-services-id' }
  const SECRET = { github: 'gh-secret', google: 'google-secret' }
  /** Sign-ins the stand-in has sent back and not yet been asked about, by code. */
  const issued = new Map<string, { provider: string; challenge: string; nonce: string | null; redirect: string; user: string }>()
  let nextUser = '1001'
  const port = await freePort()
  const provider = `http://127.0.0.1:${port}`
  const jwt = (claims: unknown) => `${base64url(new TextEncoder().encode('{"alg":"none"}'))}.${base64url(new TextEncoder().encode(JSON.stringify(claims)))}.x`

  Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      const [, name, step] = url.pathname.split('/')
      if (step === 'authorize') {
        const q = url.searchParams
        if (q.get('client_id') !== CLIENT[name as keyof typeof CLIENT] || q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256') return new Response('bad authorize', { status: 400 })
        // The relay asks for nothing beyond an id.
        if (name === 'github' && q.has('scope')) return new Response('asked for a scope', { status: 400 })
        if (name === 'google' && q.get('scope') !== 'openid') return new Response('asked for more than openid', { status: 400 })
        const code = randomToken(12)
        issued.set(code, { provider: name, challenge: q.get('code_challenge')!, nonce: q.get('nonce'), redirect: q.get('redirect_uri')!, user: nextUser })
        return Response.redirect(`${q.get('redirect_uri')}?code=${code}&state=${q.get('state')}`, 302)
      }
      if (step === 'token') {
        const form = new URLSearchParams(await request.text())
        const sign = issued.get(form.get('code') ?? '')
        issued.delete(form.get('code') ?? '')
        if (!sign || sign.provider !== name || form.get('redirect_uri') !== sign.redirect || form.get('client_id') !== CLIENT[name as keyof typeof CLIENT]) return Response.json({ error: 'bad code' }, { status: 400 })
        if ((await pkceChallenge(form.get('code_verifier') ?? '')) !== sign.challenge) return Response.json({ error: 'bad verifier' }, { status: 400 })
        if (name === 'apple') {
          // Apple's client secret is a token signed with the developer key.
          const [head, body, signature] = (form.get('client_secret') ?? '').split('.')
          const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, applePublic, fromBase64url(signature ?? ''), new TextEncoder().encode(`${head}.${body}`))
          const claims = JSON.parse(Buffer.from(fromBase64url(body ?? '')).toString()) as Record<string, unknown>
          if (!ok || claims.iss !== 'TEAM123456' || claims.sub !== CLIENT.apple || claims.aud !== 'https://appleid.apple.com') return Response.json({ error: 'bad client secret' }, { status: 400 })
        } else if (form.get('client_secret') !== SECRET[name as keyof typeof SECRET]) return Response.json({ error: 'bad secret' }, { status: 400 })
        if (name === 'github') return Response.json({ access_token: `token-for-${sign.user}` })
        return Response.json({ id_token: jwt({ iss: `${provider}/${name}`, aud: CLIENT[name as keyof typeof CLIENT], exp: Math.floor(Date.now() / 1000) + 300, sub: sign.user, nonce: sign.nonce, email: 'never@read.example' }) })
      }
      if (name === 'github' && step === 'user') {
        const user = /^Bearer token-for-(\d+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
        return user ? Response.json({ id: Number(user), login: 'never-read', email: 'never@read.example' }) : new Response('no', { status: 401 })
      }
      return new Response('not found', { status: 404 })
    },
  })

  return {
    origin: provider,
    signInAs: (user) => void (nextUser = user),
    vars: {
      GITHUB_CLIENT_ID: CLIENT.github,
      GITHUB_CLIENT_SECRET: SECRET.github,
      GOOGLE_CLIENT_ID: CLIENT.google,
      GOOGLE_CLIENT_SECRET: SECRET.google,
      APPLE_CLIENT_ID: CLIENT.apple,
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: apple.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      PROVIDER_ENDPOINTS: JSON.stringify({
        github: { authorize: `${provider}/github/authorize`, token: `${provider}/github/token`, user: `${provider}/github/user` },
        google: { authorize: `${provider}/google/authorize`, token: `${provider}/google/token`, issuers: [`${provider}/google`] },
        apple: { authorize: `${provider}/apple/authorize`, token: `${provider}/apple/token`, issuers: [`${provider}/apple`] },
      }),
    },
  }
}

/**
 * Sign the desktop app in through the stand-in, as `user`: follows the
 * redirects a browser would and swaps the one-time code for a session.
 */
export async function appSession(relay: string, standIn: StandIn, provider: string, user: string): Promise<{ token: string; account: { id: string; nickname: string } }> {
  standIn.signInAs(user)
  const verifier = randomToken()
  let address = `${relay}/auth/${provider}/start?port=51234&challenge=${await pkceChallenge(verifier)}&state=${randomToken()}`
  let cookie = ''
  for (let hop = 0; hop < 6 && !address.startsWith('http://127.0.0.1:51234/'); hop++) {
    const response = await fetch(address, { redirect: 'manual', headers: address.startsWith(relay) && cookie ? { Cookie: cookie } : {} })
    const set = response.headers.getSetCookie().map((line) => line.split(';')[0]).filter((pair) => !pair.endsWith('='))
    if (set.length) cookie = set.join('; ')
    address = new URL(response.headers.get('Location') ?? '', address).href
  }
  const response = await fetch(`${relay}/auth/exchange`, { method: 'POST', body: JSON.stringify({ code: new URL(address).searchParams.get('code'), verifier }) })
  if (!response.ok) throw new Error(`Could not sign in as ${user}: ${response.status}`)
  return (await response.json()) as Awaited<ReturnType<typeof appSession>>
}
