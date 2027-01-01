/**
 * Accounts on the relay: signing in, the session, and the account itself.
 *
 *   GET    /auth/providers            which sign-ins are set up
 *   GET    /auth/<provider>/start     send the browser to the provider
 *   GET    /auth/<provider>/callback  the provider sends it back
 *   POST   /auth/exchange             the desktop app collects its session
 *   POST   /auth/signout              end this session
 *   GET    /account                   who is signed in
 *   PATCH  /account                   change the nickname
 *   DELETE /account                   delete the account and everything under it
 *
 * The desktop app signs in through the system browser and carries its session
 * as a bearer token. A phone signs in on the remote's own page and carries it
 * as a cookie only this address reads. Either way the token is random, and
 * only its SHA-256 is kept here.
 *
 * Signing in is needed only to publish. Nothing else on the relay asks for it.
 */
import { cleanNickname, cookie, HANDOFF_SECONDS, isProvider, LIMITS, limitWindow, networkOf, pkceChallenge, randomToken, returnAddress, sameSecret, SESSION_COOKIE, SESSION_SECONDS, setCookie, sha256Hex, SIGN_IN_COOKIE, SIGN_IN_SECONDS, signInTarget, startingNickname, TOKEN, PROVIDERS, type AccountInfo, type Limit, type Provider, type SignInTarget } from '../../src/shared/account'
import { json, jsonBody, page, redirect, text } from './http'
import { authorizeAddress, identify, isConfigured, type ProviderEnv } from './providers'

export interface AccountEnv extends ProviderEnv {
  /** Accounts and everything that hangs off them. Absent until the database has been made (see cloud/README.md). */
  DB?: D1Database
  /** The relay's public address, if it is not the one requests arrive at. */
  PUBLIC_ORIGIN?: string
}

const seconds = (now: number) => Math.floor(now / 1000)

/** The relay's own address, as providers and cookies know it. */
export const originOf = (url: URL, env: AccountEnv): string => (env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : url.origin)

// ---- rate limits

/** A stand-in for a network address in the limits table: a fingerprint, not the address. */
async function addressKey(request: Request): Promise<string> {
  return (await sha256Hex(`address:${networkOf(request.headers.get('CF-Connecting-IP') ?? 'unknown')}`)).slice(0, 24)
}

/** Count one more of `limit` for `who`; false once they are over it for now. */
export async function within(db: D1Database, limit: Limit, who: string, now = Date.now()): Promise<boolean> {
  const row = await db
    .prepare('insert into rate (key, window_end, count) values (?1, ?2, 1) on conflict (key, window_end) do update set count = count + 1 returning count')
    .bind(`${limit.name}:${who}`, limitWindow(limit, now).end)
    .first<{ count: number }>()
  return (row?.count ?? 1) <= limit.max
}

const tooMany = () => json(429, { error: 'Too many requests. Try again in a little while.' }, { 'Retry-After': '60' })

// ---- sessions

export interface Session {
  account: AccountInfo
  tokenHash: string
  /**
   * What this person's rate limits are counted under: a fingerprint of the
   * sign-in itself, not the account's id, so deleting an account and making it
   * again does not start the counts afresh. The counts run out within the hour.
   */
  limitKey: string
  /** How the session arrived: a cookie can be sent by any page the browser opens, a bearer token cannot. */
  via: 'bearer' | 'cookie'
}

/** The session a request carries, if it carries a live one. */
export async function sessionOf(request: Request, env: AccountEnv, now = Date.now()): Promise<Session | null> {
  if (!env.DB) return null
  const bearer = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  const token = bearer ?? cookie(request.headers.get('Cookie'), SESSION_COOKIE)
  if (!token || !TOKEN.test(token)) return null
  const tokenHash = await sha256Hex(token)
  const row = await env.DB.prepare('select a.id, a.provider, a.provider_user, a.nickname, a.created_at from session s join account a on a.id = s.account_id where s.token_hash = ?1 and s.expires_at > ?2')
    .bind(tokenHash, seconds(now))
    .first<{ id: string; provider: Provider; provider_user: string; nickname: string; created_at: string }>()
  if (!row) return null
  const limitKey = (await sha256Hex(`who:${row.provider}:${row.provider_user}`)).slice(0, 24)
  return { account: { id: row.id, provider: row.provider, nickname: row.nickname, createdAt: row.created_at }, tokenHash, limitKey, via: bearer ? 'bearer' : 'cookie' }
}

/**
 * Whether a request that changes something really comes from where its session lives.
 * The app's bearer token is proof by itself. A cookie is sent by the browser
 * whoever asks, so a change made with one must come from the relay's own page.
 */
export function ownRequest(request: Request, url: URL, env: AccountEnv, session: Session): boolean {
  if (session.via === 'bearer') return true
  const site = request.headers.get('Sec-Fetch-Site')
  return request.headers.get('Origin') === originOf(url, env) && (site == null || site === 'same-origin')
}

async function newSession(db: D1Database, accountId: string, now: number): Promise<string> {
  const token = randomToken()
  await db.prepare('insert into session (token_hash, account_id, expires_at) values (?1, ?2, ?3)').bind(await sha256Hex(token), accountId, seconds(now) + SESSION_SECONDS).run()
  return token
}

const accountById = async (db: D1Database, id: string): Promise<AccountInfo | null> => {
  const row = await db.prepare('select id, provider, nickname, created_at from account where id = ?1').bind(id).first<{ id: string; provider: Provider; nickname: string; created_at: string }>()
  return row ? { id: row.id, provider: row.provider, nickname: row.nickname, createdAt: row.created_at } : null
}

/** Remove what has run out: old sessions, unfinished sign-ins, and rate-limit counts whose window is over. */
export async function tidy(env: AccountEnv, now = Date.now()): Promise<void> {
  if (!env.DB) return
  const at = seconds(now)
  // (`ticket` arrives with public scores; on a database without it yet, it is simply not there to tidy.)
  const tables = (await env.DB.prepare("select 1 from sqlite_master where type = 'table' and name = 'ticket'").first()) ? ['session', 'signin', 'handoff', 'ticket'] : ['session', 'signin', 'handoff']
  await env.DB.batch(tables.map((table) => env.DB!.prepare(`delete from ${table} where expires_at <= ?1`).bind(at)).concat(env.DB.prepare('delete from rate where window_end <= ?1').bind(at)))
}

// ---- the routes

const problem = (status: number, message: string, cookies: string[] = []) => {
  const headers = new Headers()
  for (const line of cookies) headers.append('Set-Cookie', line)
  return page(status, 'Sign-in did not finish', `<p>${message}</p><p>You can close this page and try again from Open Karaoke.</p>`, headers)
}

export async function accounts(request: Request, url: URL, env: AccountEnv): Promise<Response> {
  const parts = url.pathname.split('/').filter(Boolean)
  const method = request.method
  const db = env.DB

  if (url.pathname === '/auth/providers' && method === 'GET') {
    return json(200, { providers: db ? PROVIDERS.filter((provider) => isConfigured(provider, env)) : [] }, { 'Cache-Control': 'public, max-age=60' })
  }
  if (!db) return json(503, { error: 'Accounts are not switched on yet.' })
  const now = Date.now()

  // ---- signing in, in a browser
  if (parts[0] === 'auth' && parts.length === 3 && (parts[2] === 'start' || parts[2] === 'callback')) {
    if (method !== 'GET') return text(405, 'Method not allowed')
    const provider = parts[1]
    if (!isProvider(provider) || !isConfigured(provider, env)) return problem(404, 'That way of signing in is not available.')
    // A sign-in is a page the browser itself goes to. Anything else (a picture, a frame or a script
    // on some other site, say) is turned away before it is counted, so it cannot use up a network's
    // sign-ins. Starting one from another site is refused too: only the app (which opens the browser
    // afresh) and the remote's own page ever do. The callback has to allow it: the provider sends people there.
    const fetched = { mode: request.headers.get('Sec-Fetch-Mode'), dest: request.headers.get('Sec-Fetch-Dest'), site: request.headers.get('Sec-Fetch-Site') }
    if ((fetched.mode != null && fetched.mode !== 'navigate') || (fetched.dest != null && fetched.dest !== 'document') || (parts[2] === 'start' && fetched.site === 'cross-site')) {
      return text(400, 'Open this address in the browser itself.')
    }
    if (!(await within(db, LIMITS.signIn, await addressKey(request), now))) return problem(429, 'Too many sign-ins from this network. Wait a few minutes.')
    const callback = `${originOf(url, env)}/auth/${provider}/callback`

    if (parts[2] === 'start') {
      const target = signInTarget(url.searchParams)
      if (!target) return problem(400, 'This sign-in link is not complete.')
      const state = randomToken()
      const verifier = randomToken()
      const nonce = randomToken()
      await db
        .prepare('insert into signin (state_hash, provider, verifier, nonce, target, expires_at) values (?1, ?2, ?3, ?4, ?5, ?6)')
        .bind(await sha256Hex(state), provider, verifier, nonce, JSON.stringify(target), seconds(now) + SIGN_IN_SECONDS)
        .run()
      // The state goes out in the address and stays behind in a cookie: the sign-in can only be finished by the browser that began it.
      return redirect(authorizeAddress(provider, env, { state, challenge: await pkceChallenge(verifier), nonce, redirect: callback }), [setCookie(SIGN_IN_COOKIE, state, SIGN_IN_SECONDS)])
    }

    const forget = [setCookie(SIGN_IN_COOKIE, '', 0)]
    const state = url.searchParams.get('state') ?? ''
    const began = cookie(request.headers.get('Cookie'), SIGN_IN_COOKIE) ?? ''
    if (!TOKEN.test(state) || !sameSecret(state, began)) return problem(400, 'This sign-in was not started in this browser, or it was started too long ago.', forget)
    // Taken out as it is read: a sign-in can be finished once.
    const begun = await db
      .prepare('delete from signin where state_hash = ?1 and provider = ?2 and expires_at > ?3 returning verifier, nonce, target')
      .bind(await sha256Hex(state), provider, seconds(now))
      .first<{ verifier: string; nonce: string; target: string }>()
    if (!begun) return problem(400, 'This sign-in was started too long ago.', forget)
    const code = url.searchParams.get('code') ?? ''
    if (!code || code.length > 2048) return problem(400, 'Sign-in was cancelled.', forget)

    const providerUser = await identify(provider, env, code, { verifier: begun.verifier, nonce: begun.nonce, redirect: callback }, now)
    if (!providerUser) return problem(502, 'The sign-in service did not confirm who you are.', forget)

    await db
      .prepare('insert into account (id, provider, provider_user, nickname, created_at) values (?1, ?2, ?3, ?4, ?5) on conflict (provider, provider_user) do nothing')
      .bind(crypto.randomUUID(), provider, providerUser, startingNickname(), new Date(now).toISOString().slice(0, 10))
      .run()
    const account = await db.prepare('select id from account where provider = ?1 and provider_user = ?2').bind(provider, providerUser).first<{ id: string }>()
    if (!account) return problem(500, 'The account could not be opened.', forget)

    const target = JSON.parse(begun.target) as SignInTarget
    if (target.kind === 'phone') {
      // A phone: the session is a cookie, and the browser goes back to its party.
      return redirect(returnAddress(target, ''), [...forget, setCookie(SESSION_COOKIE, await newSession(db, account.id, now), SESSION_SECONDS)])
    }
    // The desktop app: it is handed a one-time code on its own computer, which only it can turn into a session.
    const handoff = randomToken()
    await db.prepare('insert into handoff (code_hash, account_id, challenge, expires_at) values (?1, ?2, ?3, ?4)').bind(await sha256Hex(handoff), account.id, target.challenge, seconds(now) + HANDOFF_SECONDS).run()
    return redirect(returnAddress(target, handoff), forget)
  }

  // ---- the desktop app collecting its session
  if (url.pathname === '/auth/exchange') {
    if (method !== 'POST') return text(405, 'Method not allowed')
    if (!(await within(db, LIMITS.exchange, await addressKey(request), now))) return tooMany()
    const body = await jsonBody(request)
    const code = typeof body?.code === 'string' ? body.code : ''
    const verifier = typeof body?.verifier === 'string' ? body.verifier : ''
    if (!TOKEN.test(code) || !TOKEN.test(verifier)) return json(400, { error: 'Bad request' })
    const waiting = await db
      .prepare('delete from handoff where code_hash = ?1 and expires_at > ?2 returning account_id, challenge')
      .bind(await sha256Hex(code), seconds(now))
      .first<{ account_id: string; challenge: string }>()
    if (!waiting || !sameSecret(await pkceChallenge(verifier), waiting.challenge)) return json(400, { error: 'This sign-in has run out. Start again.' })
    const account = await accountById(db, waiting.account_id)
    if (!account) return json(400, { error: 'This sign-in has run out. Start again.' })
    return json(200, { token: await newSession(db, account.id, now), account })
  }

  // ---- everything below needs a session
  const session = await sessionOf(request, env, now)

  if (url.pathname === '/account' && method === 'GET') {
    return session ? json(200, { account: session.account }) : json(401, { error: 'Not signed in' })
  }

  const signOut = url.pathname === '/auth/signout' && method === 'POST'
  const change = url.pathname === '/account' && (method === 'PATCH' || method === 'DELETE')
  if (!signOut && !change) return url.pathname === '/account' || url.pathname === '/auth/signout' ? text(405, 'Method not allowed') : text(404, 'Not found')

  const gone = [setCookie(SESSION_COOKIE, '', 0)]
  const withCookie = (response: Response, cookies: string[]) => {
    for (const line of cookies) response.headers.append('Set-Cookie', line)
    return response
  }
  if (!session) return signOut ? withCookie(json(200, { ok: true }), gone) : json(401, { error: 'Not signed in' })
  if (!ownRequest(request, url, env, session)) return json(403, { error: 'Not allowed from here' })

  // Signing out is never refused for being too frequent: it removes only the session that asks.
  if (signOut) {
    await db.prepare('delete from session where token_hash = ?1').bind(session.tokenHash).run()
    return withCookie(json(200, { ok: true }), session.via === 'cookie' ? gone : [])
  }

  if (!(await within(db, method === 'DELETE' ? LIMITS.remove : LIMITS.account, session.limitKey, now))) return tooMany()

  if (method === 'PATCH') {
    const nickname = cleanNickname((await jsonBody(request))?.nickname)
    if (!nickname) return json(400, { error: 'Choose a nickname' })
    await db.prepare('update account set nickname = ?1 where id = ?2').bind(nickname, session.account.id).run()
    return json(200, { account: { ...session.account, nickname } })
  }

  // Delete: the account and everything under it, in one step.
  await deleteAccount(db, session.account.id)
  return withCookie(json(200, { ok: true }), session.via === 'cookie' ? gone : [])
}

/**
 * Everything kept for an account, removed together. Later tables that hang
 * off an account (scores, their traces) add their own line here.
 *
 * Charts the account shared are the exception, as the terms say: they were
 * given to everyone, so they stay, with nobody's name on them. Opinions the
 * account gave about other people's charts go, and those charts are counted again.
 * (On a database that has no charts yet, those statements are left out.)
 *
 * Rate-limit counts are left to run out by themselves (within the hour): they are
 * kept under a fingerprint of the sign-in, so that deleting an account and making
 * it again is no way round a limit.
 */
export async function deleteAccount(db: D1Database, id: string): Promise<void> {
  const sharing = (await db.prepare("select 1 from sqlite_master where type = 'table' and name = 'chart_report'").first()) != null
  const scored = (await db.prepare("select 1 from sqlite_master where type = 'table' and name = 'score'").first()) != null
  await db.batch([
    // Every score the account published goes, with its trace.
    ...(scored ? [db.prepare('delete from score where account_id = ?1').bind(id)] : []),
    ...(sharing
      ? [
          db.prepare('update chart set author_id = null where author_id = ?1').bind(id),
          db.prepare('update chart set good = good - (select count(*) from chart_report r where r.chart_id = chart.id and r.account_id = ?1 and r.good = 1), bad = bad - (select count(*) from chart_report r where r.chart_id = chart.id and r.account_id = ?1 and r.good = 0) where id in (select chart_id from chart_report where account_id = ?1)').bind(id),
          db.prepare('delete from chart_report where account_id = ?1').bind(id),
        ]
      : []),
    db.prepare('delete from session where account_id = ?1').bind(id),
    db.prepare('delete from handoff where account_id = ?1').bind(id),
    db.prepare('delete from account where id = ?1').bind(id),
  ])
}
