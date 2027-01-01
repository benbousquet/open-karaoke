/**
 * The app's own account: signing in, staying signed in, signing out, deleting.
 *
 * Signing in happens in the system browser, at the relay, which talks to
 * GitHub, Google or Apple and keeps their secrets. The app never sees a
 * password. What comes back is a one-time code, delivered to a small listener
 * on this computer alone (127.0.0.1), which the app swaps for a session by
 * proving it is the app that started the sign-in (a PKCE challenge it made).
 *
 * The session is a random token. It is kept encrypted with the operating
 * system's secure store (the Keychain, DPAPI, the Secret Service); where there
 * is none, it is not kept at all, and lasts only until the app closes.
 *
 * Nothing here is needed to sing. An account only matters for publishing.
 */
import { promises as fs, readFileSync } from 'node:fs'
import http from 'node:http'
import { isProvider, pkceChallenge, PROVIDERS, randomToken, sameSecret, TOKEN, type AccountInfo, type Provider } from '@shared/account'
import type { AccountState } from '@shared/types'

/** The operating system's secure store, as much of it as this needs (Electron's `safeStorage`). */
export interface Vault {
  /** Whether what is sealed is really protected. False where the only choice would be plain text. */
  available(): Promise<boolean>
  seal(text: string): Promise<Buffer>
  open(sealed: Buffer): Promise<string>
}

const SIGN_IN_WITHIN = 5 * 60_000
const ANSWER_WITHIN = 10_000
/** How many one-time codes a single sign-in will put to the relay before it stops listening to any more. */
const MOST_CODES = 5

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

interface Kept {
  token: string
  account: AccountInfo
}

const isAccount = (value: unknown): value is AccountInfo => {
  const account = value as AccountInfo | null
  return !!account && typeof account.id === 'string' && isProvider(account.provider) && typeof account.nickname === 'string' && typeof account.createdAt === 'string'
}

export class Account {
  private kept: Kept | null = null
  private offered: Provider[] | null = null
  private signingIn: { stop(): void } | null = null
  private loading: Promise<void> | null = null
  /** Whether the secure store really protects what it is given. Known once `load()` has run. */
  private safe = false

  /**
   * @param file    where the sealed session is kept
   * @param relay   the relay's address
   * @param vault   the operating system's secure store
   * @param browse  opens an address in the system browser
   * @param changed called whenever `state()` would answer differently
   * @param allowed whether the app may talk to Open Karaoke's servers at all (the cloud switch, src/main/cloud.ts)
   */
  constructor(
    private readonly file: string,
    private readonly relay: string,
    private readonly vault: Vault,
    private readonly browse: (address: string) => Promise<void>,
    private readonly changed: () => void,
    private readonly allowed: () => boolean = () => true,
  ) {}

  /**
   * Open the saved session, once. Not done as the app starts up, because the
   * secure store cannot be used until the app is ready; everything that needs
   * the session waits for this first.
   */
  private load(): Promise<void> {
    return (this.loading ??= (async () => {
      try {
        this.safe = await this.vault.available()
        if (!this.safe) return
        const saved = JSON.parse(await this.vault.open(readFileSync(this.file))) as Partial<Kept>
        if (typeof saved.token === 'string' && TOKEN.test(saved.token) && isAccount(saved.account)) this.kept = { token: saved.token, account: saved.account }
      } catch {
        // never signed in, or the file cannot be opened on this computer: signed out
      }
    })())
  }

  /** What the window is shown. Signed out until `refresh()` (or anything else here) has opened the saved session. */
  state(): AccountState {
    return {
      account: this.kept ? { provider: this.kept.account.provider, nickname: this.kept.account.nickname } : null,
      providers: this.offered ?? [],
      signingIn: this.signingIn != null,
      remembered: this.safe,
    }
  }

  /** The header that proves who is publishing, or null when nobody is signed in. */
  async authorization(): Promise<string | null> {
    await this.load()
    return this.kept ? `Bearer ${this.kept.token}` : null
  }

  private async ask(method: string, path: string, body?: unknown): Promise<Response> {
    // With Open Karaoke cloud switched off, nothing is asked of its servers.
    if (!this.allowed()) throw new Error('Open Karaoke cloud is switched off')
    return fetch(this.relay + path, {
      method,
      headers: { ...(this.kept ? { Authorization: `Bearer ${this.kept.token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ANSWER_WITHIN),
    })
  }

  private async keep(kept: Kept | null): Promise<void> {
    this.kept = kept
    try {
      if (kept && this.safe) await fs.writeFile(this.file, await this.vault.seal(JSON.stringify(kept)), { mode: 0o600 })
      else await fs.rm(this.file, { force: true })
    } catch {
      // it could not be written: signed in until the app closes
    }
    this.changed()
  }

  /** The account as last known, once the saved session has been opened. Asks the relay nothing. */
  async known(): Promise<AccountState> {
    await this.load()
    return this.state()
  }

  /**
   * Ask the relay which sign-ins it offers and whether the saved session still
   * stands. Called when the app starts and when Settings opens. If the relay
   * cannot be reached, things stay as they were.
   */
  async refresh(): Promise<AccountState> {
    await this.load()
    try {
      const response = await this.ask('GET', '/auth/providers')
      if (response.ok) {
        const { providers } = (await response.json()) as { providers?: unknown }
        this.offered = Array.isArray(providers) ? PROVIDERS.filter((provider) => providers.includes(provider)) : []
      }
      if (this.kept) {
        const me = await this.ask('GET', '/account')
        if (me.status === 401) await this.keep(null)
        else if (me.ok) {
          const { account } = (await me.json()) as { account?: unknown }
          if (isAccount(account)) await this.keep({ token: this.kept.token, account })
        }
      }
    } catch {
      // offline: keep what we have
    }
    this.changed()
    return this.state()
  }

  /**
   * Sign in with `provider` through the system browser.
   * @param landing what the browser's page says once it is done (already in the user's language)
   * @returns whether the app ended up signed in
   */
  async signIn(provider: Provider, landing: string): Promise<boolean> {
    await this.load()
    this.cancel()
    if (!this.allowed()) return false
    const verifier = randomToken()
    const challenge = await pkceChallenge(verifier)
    /** This sign-in's own mark: the relay hands it back with the code, and nothing without it is listened to. */
    const mark = randomToken()
    const page = (text: string) =>
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Karaoke</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#061422;color:#eaf6ff;font:600 1.1rem/1.5 system-ui;text-align:center;padding:32px"><p>${escapeHtml(text)}</p>`
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" }

    /** Swap a one-time code for a session. Only the code the relay made for this very sign-in will do. */
    const exchange = async (code: string): Promise<boolean> => {
      try {
        const response = await this.ask('POST', '/auth/exchange', { code, verifier })
        const answer = (await response.json()) as { token?: unknown; account?: unknown }
        if (!response.ok || typeof answer.token !== 'string' || !TOKEN.test(answer.token) || !isAccount(answer.account)) return false
        await this.keep({ token: answer.token, account: answer.account })
        return true
      } catch {
        return false
      }
    }

    const signedIn = await new Promise<boolean>((resolve) => {
      // Only this computer can reach it, and only for as long as the sign-in takes.
      const server = http.createServer((request, response) => {
        // Matched as text, not parsed: nothing odd in an address can throw here.
        const arrived = request.method === 'GET' ? /^\/signed-in\?state=([A-Za-z0-9_-]{43})&code=([A-Za-z0-9_-]{43})$/.exec(request.url ?? '') : null
        // Only the relay was told this sign-in's mark, so only its return carries it. Anything
        // else that knocks (another program, a page guessing the port) is not found, and costs nothing.
        if (!arrived || !sameSecret(arrived[1], mark)) {
          response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
          return
        }
        // One at a time, so a return that arrives while another is being checked waits its turn.
        queue = queue.then(async () => {
          if (over) return void response.writeHead(410, { 'Content-Type': 'text/plain' }).end('This sign-in is over.')
          // Each code is put to the relay, so only a few are ever tried.
          if (tries >= MOST_CODES) return void response.writeHead(429, { 'Content-Type': 'text/plain' }).end('Too many attempts')
          tries++
          // A code that is not this sign-in's own changes nothing: the app goes on waiting for the real one.
          if (!(await exchange(arrived[2]))) return void response.writeHead(400, { 'Content-Type': 'text/plain' }).end('This is not the sign-in Open Karaoke is waiting for.')
          response.writeHead(200, headers).end(page(landing))
          finish(true)
        })
      })
      let queue: Promise<void> = Promise.resolve()
      let tries = 0
      let over = false
      const timer = setTimeout(() => finish(false), SIGN_IN_WITHIN)
      const finish = (ok: boolean): void => {
        over = true
        clearTimeout(timer)
        server.close()
        server.closeIdleConnections()
        if (this.signingIn === mine) this.signingIn = null
        resolve(ok)
      }
      const mine = { stop: () => finish(false) }
      this.signingIn = mine
      server.once('error', () => finish(false))
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as { port: number }
        this.changed()
        this.browse(`${this.relay}/auth/${provider}/start?port=${port}&challenge=${challenge}&state=${mark}`).catch(() => finish(false))
      })
    })
    this.changed()
    return signedIn
  }

  /** Give up on a sign-in that is waiting for the browser. */
  cancel(): void {
    this.signingIn?.stop()
  }

  /** End the session here and on the relay. Signed out here even if the relay cannot be told. */
  async signOut(): Promise<void> {
    await this.load()
    // Signing out has to reach the relay to end the session there, so it waits for the cloud to be switched back on.
    if (!this.kept || !this.allowed()) return
    await this.ask('POST', '/auth/signout').catch(() => undefined)
    await this.keep(null)
  }

  /** Change the nickname. @returns whether the relay took it */
  async rename(nickname: string): Promise<boolean> {
    await this.load()
    if (!this.kept) return false
    try {
      const response = await this.ask('PATCH', '/account', { nickname })
      const { account } = (await response.json()) as { account?: unknown }
      if (!response.ok || !isAccount(account)) return false
      await this.keep({ token: this.kept.token, account })
      return true
    } catch {
      return false
    }
  }

  /**
   * Delete the account and everything under it. Unlike signing out, this only
   * counts once the relay has confirmed it. @returns whether it is gone
   */
  async remove(): Promise<boolean> {
    await this.load()
    if (!this.kept) return false
    try {
      const response = await this.ask('DELETE', '/account')
      // Gone now, or gone already.
      if (!response.ok && response.status !== 401) return false
    } catch {
      return false
    }
    await this.keep(null)
    return true
  }
}
