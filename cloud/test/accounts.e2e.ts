/**
 * Accounts, end to end, on this machine: the relay under `wrangler dev --local`
 * with a throwaway database, signing in against a stand-in for GitHub, Google
 * and Apple that runs here too. No real credentials, nothing deployed.
 *
 *   bun cloud/test/accounts.e2e.ts
 *
 * Everything it writes (the test settings, the database, wrangler's own
 * folder) goes in a temporary folder outside the repository, removed at the end.
 */
import { pkceChallenge, randomToken, SESSION_COOKIE, SIGN_IN_COOKIE } from '../../src/shared/account'
import { check, done, jar, startRelay, type Jar } from './harness'
import { startStandIn } from './standin'

const standIn = await startStandIn()
const provider = standIn.origin
const relay = await startRelay({ migrations: ['0001_charts.sql', '0002_accounts.sql'], vars: standIn.vars })
const { origin } = relay

/** Follow a sign-in as a browser would, up to the address the relay finally sends it to. */
async function browse(cookies: Jar, start: string): Promise<{ last: Response; landed: string }> {
  let address = start
  for (let hop = 0; hop < 6; hop++) {
    const own = address.startsWith(origin)
    const response = await fetch(address, { redirect: 'manual', headers: own ? { Cookie: cookies.header() } : {} })
    if (own) cookies.take(response)
    const next = response.headers.get('Location')
    if (response.status !== 302 || !next) return { last: response, landed: address }
    address = new URL(next, address).href
    if (!address.startsWith(origin) && !address.startsWith(provider)) return { last: response, landed: address }
  }
  throw new Error('Too many redirects')
}

/** Sign the desktop app in: returns its session token. */
async function appSignIn(name: string, user: string): Promise<{ token: string; account: { id: string; nickname: string; provider: string; createdAt: string } }> {
  standIn.signInAs(user)
  const verifier = randomToken()
  const mark = randomToken()
  const { landed } = await browse(jar(), `${origin}/auth/${name}/start?port=51234&challenge=${await pkceChallenge(verifier)}&state=${mark}`)
  const back = new URL(landed)
  check(`${name}: the browser is sent back to the app on this computer`, back.origin === 'http://127.0.0.1:51234' && back.pathname === '/signed-in' && back.searchParams.get('state') === mark)
  const response = await fetch(`${origin}/auth/exchange`, { method: 'POST', body: JSON.stringify({ code: back.searchParams.get('code'), verifier }) })
  check(`${name}: the app swaps its one-time code for a session`, response.status === 200)
  return (await response.json()) as Awaited<ReturnType<typeof appSignIn>>
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

try {
  // ---- what is on offer, and the pages
  const offered = (await (await fetch(`${origin}/auth/providers`)).json()) as { providers: string[] }
  check('all three providers are offered once configured', offered.providers.join() === 'github,google,apple')
  for (const name of ['privacy', 'terms']) {
    const response = await fetch(`${origin}/${name}`)
    const body = await response.text()
    check(`/${name} is a page that can run nothing`, response.status === 200 && (response.headers.get('Content-Security-Policy') ?? '').startsWith("default-src 'none'") && !body.includes('<script'))
  }
  check('nobody is signed in to begin with', (await fetch(`${origin}/account`)).status === 401)

  // ---- the desktop app, with each provider
  const github = await appSignIn('github', '1001')
  check('a new account has a nickname that says nothing about the person', /^Singer \d{4}$/.test(github.account.nickname) && github.account.provider === 'github')
  check('the account knows the day it was made and no more', /^\d{4}-\d\d-\d\d$/.test(github.account.createdAt))
  const again = await appSignIn('github', '1001')
  check('signing in again is the same account, with a new session', again.account.id === github.account.id && again.token !== github.token)
  const google = await appSignIn('google', '1001')
  check('the same id at another provider is another account', google.account.id !== github.account.id && google.account.provider === 'google')
  const viaApple = await appSignIn('apple', '000123.abc.456')
  check('Apple signs in with a signed client secret', viaApple.account.provider === 'apple')

  // ---- the account
  const me = await fetch(`${origin}/account`, { headers: bearer(github.token) })
  check('the session says who is signed in', me.status === 200 && ((await me.json()) as { account: { id: string } }).account.id === github.account.id)
  const renamed = await fetch(`${origin}/account`, { method: 'PATCH', headers: bearer(github.token), body: JSON.stringify({ nickname: '  Mi\u202eka   K ' }) })
  check('a nickname is tidied as it is kept', ((await renamed.json()) as { account: { nickname: string } }).account.nickname === 'Mika K')
  check('an empty nickname is refused', (await fetch(`${origin}/account`, { method: 'PATCH', headers: bearer(github.token), body: JSON.stringify({ nickname: ' \u200b ' }) })).status === 400)
  check('a made-up token is nobody', (await fetch(`${origin}/account`, { headers: bearer(randomToken()) })).status === 401)

  // ---- what is kept
  const kept = relay.sql('select * from account order by created_at') as Record<string, unknown>[]
  check('an account row holds provider, provider id, nickname, day, and nothing else', Object.keys(kept[0]).sort().join() === 'created_at,id,nickname,provider,provider_user')
  const everything = JSON.stringify([kept, relay.sql('select * from session'), relay.sql('select * from rate')])
  check('no token, email or login name is kept', !everything.includes(github.token) && !everything.includes('never') && !everything.includes('example'))

  // ---- things that must not work
  {
    const verifier = randomToken()
    const mark = randomToken()
    standIn.signInAs('2002')
    const { landed } = await browse(jar(), `${origin}/auth/github/start?port=51234&challenge=${await pkceChallenge(verifier)}&state=${mark}`)
    const code = new URL(landed).searchParams.get('code')
    const wrong = await fetch(`${origin}/auth/exchange`, { method: 'POST', body: JSON.stringify({ code, verifier: randomToken() }) })
    check('a one-time code is useless without the app’s own verifier', wrong.status === 400)
    const late = await fetch(`${origin}/auth/exchange`, { method: 'POST', body: JSON.stringify({ code, verifier }) })
    check('and it is spent by the attempt', late.status === 400)
  }
  {
    // Someone else's browser is handed the link a victim's sign-in came back on.
    const victim = jar()
    const begun = await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual' })
    victim.take(begun)
    const atProvider = await fetch(begun.headers.get('Location')!, { redirect: 'manual' })
    const callback = atProvider.headers.get('Location')!
    const stranger = await fetch(callback, { redirect: 'manual' })
    check('a sign-in cannot be finished in a browser that did not start it', stranger.status === 400 && !stranger.headers.get('Set-Cookie')?.includes(`${SESSION_COOKIE}=ey`))
    const first = await fetch(callback, { redirect: 'manual', headers: { Cookie: victim.header() } })
    check('in the browser that started it, it finishes', first.status === 302 && first.headers.get('Location') === '/r/abcdefgh2345')
    const replay = await fetch(callback, { redirect: 'manual', headers: { Cookie: victim.header() } })
    check('and only once', replay.status === 400)
  }
  for (const bad of ['port=80&challenge=x', 'party=../../x', 'port=51234&challenge=short', `port=51234&challenge=${await pkceChallenge('x')}`, '']) {
    const response = await fetch(`${origin}/auth/github/start?${bad}`, { redirect: 'manual' })
    check(`a sign-in that would return somewhere odd is refused (${bad || 'nothing'})`, response.status === 400 && !response.headers.get('Location'))
  }
  check('an unknown provider is refused', (await fetch(`${origin}/auth/myspace/start?party=abcdefgh2345`, { redirect: 'manual' })).status === 404)

  // ---- a phone
  const phone = jar()
  standIn.signInAs('3003')
  const { landed: phoneLanded } = await browse(phone, `${origin}/auth/google/start?party=abcdefgh2345`)
  check('a phone is sent back to its party', phoneLanded === `${origin}/r/abcdefgh2345`)
  const phoneCookie = phone.lines.find((line) => line.startsWith(`${SESSION_COOKIE}=`)) ?? ''
  check('its session is a cookie scripts cannot read, for this site only', /; Secure; HttpOnly; SameSite=Lax$/.test(phoneCookie) && phoneCookie.includes('Path=/;') && !/Domain=/i.test(phoneCookie))
  check('the sign-in cookie is cleared', !phone.header().includes(`${SIGN_IN_COOKIE}=`))
  const phoneMe = await fetch(`${origin}/account`, { headers: { Cookie: phone.header() } })
  check('the phone is signed in', phoneMe.status === 200)
  const crossSite = await fetch(`${origin}/account`, { method: 'DELETE', headers: { Cookie: phone.header(), Origin: 'https://evil.example' } })
  const noOrigin = await fetch(`${origin}/account`, { method: 'DELETE', headers: { Cookie: phone.header() } })
  check('another site cannot delete the account with the phone’s cookie', crossSite.status === 403 && noOrigin.status === 403 && (await fetch(`${origin}/account`, { headers: { Cookie: phone.header() } })).status === 200)
  const own = await fetch(`${origin}/account`, { method: 'DELETE', headers: { Cookie: phone.header(), Origin: origin } })
  check('the remote’s own page can', own.status === 200 && (own.headers.get('Set-Cookie') ?? '').startsWith(`${SESSION_COOKIE}=;`))
  check('and the account is gone', (await fetch(`${origin}/account`, { headers: { Cookie: phone.header() } })).status === 401 && (relay.sql("select count(*) as n from account where provider_user = '3003'") as { n: number }[])[0].n === 0)

  // ---- signing out and deleting, from the app
  check('signing out ends that session', (await fetch(`${origin}/auth/signout`, { method: 'POST', headers: bearer(again.token) })).status === 200 && (await fetch(`${origin}/account`, { headers: bearer(again.token) })).status === 401)
  check('and leaves the other one', (await fetch(`${origin}/account`, { headers: bearer(github.token) })).status === 200)
  check('deleting removes the account', (await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(github.token) })).status === 200)
  const left = relay.sql(`select (select count(*) from account where id = '${github.account.id}') as accounts, (select count(*) from session where account_id = '${github.account.id}') as sessions`) as { accounts: number; sessions: number }[]
  check('with every session under it', left[0].accounts === 0 && left[0].sessions === 0 && (await fetch(`${origin}/account`, { headers: bearer(github.token) })).status === 401)

  // ---- limits
  const asPicture = await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual', headers: { 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' } })
  check('a sign-in asked for as a picture on some other page is turned away', asPicture.status === 400 && !asPicture.headers.get('Location'))
  const inFrame = await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual', headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' } })
  const fromElsewhere = await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual', headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'cross-site' } })
  check('so is one in a frame, or started by a link on another site', inFrame.status === 400 && fromElsewhere.status === 400)
  const fromOwnPage = await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual', headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'same-origin' } })
  check('the remote’s own page, and a browser opened afresh, may start one', fromOwnPage.status === 302)
  const lastSession = await appSignIn('google', '1001')
  let refused = 0
  for (let tries = 0; tries < 35; tries++) if ((await fetch(`${origin}/account`, { method: 'PATCH', headers: bearer(google.token), body: JSON.stringify({ nickname: `N${tries}` }) })).status === 429) refused++
  check('changes to an account are rate-limited', refused > 0 && refused < 35)
  check('a flood of changes does not stop the owner signing out', (await fetch(`${origin}/auth/signout`, { method: 'POST', headers: bearer(lastSession.token) })).status === 200 && (await fetch(`${origin}/account`, { headers: bearer(lastSession.token) })).status === 401)
  check('or deleting the account', (await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(google.token) })).status === 200)
  let stopped = 0
  for (let tries = 0; tries < 25; tries++) if ((await fetch(`${origin}/auth/exchange`, { method: 'POST', body: '{}' })).status === 429) stopped++
  check('so is collecting a session', stopped > 0)
  let blocked = 0
  for (let tries = 0; tries < 45; tries++) if ((await fetch(`${origin}/auth/github/start?party=abcdefgh2345`, { redirect: 'manual' })).status === 429) blocked++
  check('and so is signing in', blocked > 0)
} finally {
  relay.stop()
}
done()
