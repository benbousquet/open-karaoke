import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pkceChallenge, randomToken, type AccountInfo } from '@shared/account'
import { Account, type Vault } from './account'

/** A secure store that is only a disguise, so the test can tell sealed from plain. */
const vault = (available = true): Vault => ({
  available: async () => available,
  seal: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString('base64')}`),
  open: async (sealed) => Buffer.from(sealed.toString().replace(/^sealed:/, ''), 'base64').toString(),
})

/** A stand-in for the relay: one account, sessions it remembers, and a count of what was asked. */
function fakeRelay() {
  const account: AccountInfo = { id: 'a1', provider: 'github', nickname: 'Singer 1234', createdAt: '2026-12-31' }
  const sessions = new Set<string>()
  const handoffs = new Map<string, string>()
  let deleted = false
  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Record<string, string>
    const send = (status: number, value: unknown) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    const token = (request.headers.authorization ?? '').replace('Bearer ', '')
    const route = `${request.method} ${request.url}`
    if (route === 'GET /auth/providers') return send(200, { providers: ['github', 'google', 'nonsense'] })
    if (route === 'POST /auth/exchange') {
      const challenge = handoffs.get(body.code)
      handoffs.delete(body.code)
      if (!challenge || (await pkceChallenge(body.verifier)) !== challenge) return send(400, { error: 'no' })
      const made = randomToken()
      sessions.add(made)
      return send(200, { token: made, account })
    }
    if (!sessions.has(token) || deleted) return send(401, { error: 'Not signed in' })
    if (route === 'GET /account') return send(200, { account })
    if (route === 'PATCH /account') return send(200, { account: Object.assign(account, { nickname: body.nickname.trim() }) })
    if (route === 'POST /auth/signout') return send(200, { ok: sessions.delete(token) })
    if (route === 'DELETE /account') return send(200, { ok: (deleted = true) })
    send(404, {})
  })
  return {
    sessions,
    handoffs,
    start: () => new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`))),
    stop: () => server.close(),
  }
}

describe('the app’s account', () => {
  let folder: string
  let relay: ReturnType<typeof fakeRelay>
  let origin: string
  let changes: number
  /** What the system browser does with the address it is given. */
  let browser: (address: string) => Promise<void>
  const make = (safe = true) => new Account(path.join(folder, 'account.bin'), origin, vault(safe), (address) => browser(address), () => changes++)
  /** A browser that signs in at once: the relay would send it back to the app with a one-time code. */
  const signsIn = async (address: string): Promise<void> => {
    const url = new URL(address)
    const code = randomToken()
    relay.handoffs.set(code, url.searchParams.get('challenge')!)
    const page = await fetch(`http://127.0.0.1:${url.searchParams.get('port')}/signed-in?state=${url.searchParams.get('state')}&code=${code}`)
    expect(await page.text()).toContain('All &#60;done&#62;')
  }

  beforeEach(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'account-test-'))
    relay = fakeRelay()
    origin = await relay.start()
    changes = 0
    browser = signsIn
  })
  afterEach(() => {
    relay.stop()
    rmSync(folder, { recursive: true, force: true })
  })

  it('starts signed out, knowing only the sign-ins the relay offers that it knows too', async () => {
    const account = make()
    expect(account.state().account).toBeNull()
    expect(await account.authorization()).toBeNull()
    expect((await account.refresh()).providers).toEqual(['github', 'google'])
  })

  it('signs in through the browser and keeps the session sealed', async () => {
    const account = make()
    let asked = ''
    browser = (address) => {
      asked = address
      return signsIn(address)
    }
    expect(await account.signIn('github', 'All <done>')).toBe(true)
    expect(asked).toMatch(new RegExp(`^${origin}/auth/github/start\\?port=\\d+&challenge=[A-Za-z0-9_-]{43}&state=[A-Za-z0-9_-]{43}$`))
    expect(account.state()).toMatchObject({ account: { provider: 'github', nickname: 'Singer 1234' }, signingIn: false, remembered: true })
    const token = (await account.authorization())!.replace('Bearer ', '')
    expect(relay.sessions.has(token)).toBe(true)
    const onDisk = readFileSync(path.join(folder, 'account.bin'), 'utf8')
    expect(onDisk.startsWith('sealed:')).toBe(true)
    expect(onDisk).not.toContain(token)
    // The next run of the app is still signed in, before it has asked the relay anything.
    expect((await make().known()).account?.nickname).toBe('Singer 1234')
    expect(changes).toBeGreaterThan(0)
  })

  it('is not ended, or slowed, by anything that is not its own return', async () => {
    const account = make()
    browser = async (address) => {
      const url = new URL(address)
      const door = `http://127.0.0.1:${url.searchParams.get('port')}`
      const mark = url.searchParams.get('state')
      // Without this sign-in's mark nothing is found, however often it is tried, and none of it counts.
      for (let knock = 0; knock < 20; knock++) expect((await fetch(`${door}/signed-in?state=${randomToken()}&code=${randomToken()}`)).status).toBe(404)
      expect((await fetch(`${door}/signed-in?code=${randomToken()}`)).status).toBe(404)
      expect((await fetch(`${door}//signed-in?state=${mark}&code=${randomToken()}`)).status).toBe(404)
      expect((await fetch(`${door}/other?state=${mark}&code=${randomToken()}`)).status).toBe(404)
      // With the mark but a code the relay never issued for this app: refused, and the app goes on waiting.
      expect((await fetch(`${door}/signed-in?state=${mark}&code=${randomToken()}`)).status).toBe(400)
      expect(account.state()).toMatchObject({ account: null, signingIn: true })
      // Then the real one arrives.
      await signsIn(address)
    }
    expect(await account.signIn('github', 'All <done>')).toBe(true)
    expect(account.state().account?.nickname).toBe('Singer 1234')
  })

  it('can be cancelled while the browser is open', async () => {
    const account = make()
    let opened = 0
    browser = async () => {
      opened++
      expect(account.state().signingIn).toBe(true)
      account.cancel()
    }
    expect(await account.signIn('google', 'x')).toBe(false)
    expect(opened).toBe(1)
    expect(account.state().signingIn).toBe(false)
  })

  it('does not keep the session where there is no secure store', async () => {
    const account = make(false)
    expect(await account.signIn('github', 'All <done>')).toBe(true)
    expect(account.state()).toMatchObject({ account: { nickname: 'Singer 1234' }, remembered: false })
    expect(existsSync(path.join(folder, 'account.bin'))).toBe(false)
    expect((await make(false).known()).account).toBeNull()
  })

  it('renames, and forgets a session the relay no longer knows', async () => {
    const account = make()
    await account.signIn('github', 'All <done>')
    expect(await account.rename('  Mika ')).toBe(true)
    expect(account.state().account?.nickname).toBe('Mika')
    relay.sessions.clear()
    expect((await account.refresh()).account).toBeNull()
    expect(existsSync(path.join(folder, 'account.bin'))).toBe(false)
  })

  it('signs out here even when the relay cannot be told', async () => {
    const account = make()
    await account.signIn('github', 'All <done>')
    relay.stop()
    await account.signOut()
    expect(account.state().account).toBeNull()
    expect(existsSync(path.join(folder, 'account.bin'))).toBe(false)
  })

  it('deletes only once the relay has confirmed it', async () => {
    const account = make()
    await account.signIn('github', 'All <done>')
    const unreachable = new Account(path.join(folder, 'account.bin'), 'http://127.0.0.1:9', vault(), browser, () => undefined)
    expect(await unreachable.remove()).toBe(false)
    expect(unreachable.state().account).not.toBeNull()
    expect(existsSync(path.join(folder, 'account.bin'))).toBe(true)
    expect(await account.remove()).toBe(true)
    expect(account.state().account).toBeNull()
    expect(existsSync(path.join(folder, 'account.bin'))).toBe(false)
  })

  it('asks the relay nothing while Open Karaoke cloud is switched off', async () => {
    let cloud = true
    const account = new Account(path.join(folder, 'account.bin'), origin, vault(), (address) => browser(address), () => changes++, () => cloud)
    await account.signIn('github', 'All <done>')
    cloud = false
    let opened = 0
    browser = async () => void opened++
    expect(await account.signIn('google', 'x')).toBe(false)
    expect(opened).toBe(0)
    expect(await account.rename('Other')).toBe(false)
    expect(await account.remove()).toBe(false)
    await account.signOut()
    // Still signed in here and there: nothing was sent, so nothing is pretended.
    expect((await account.refresh()).account?.nickname).toBe('Singer 1234')
    expect(relay.sessions.size).toBe(1)
  })

  it('puts only a few codes to the relay, even from something that knows the mark', async () => {
    const account = make()
    let answers: number[] = []
    browser = async (address) => {
      const url = new URL(address)
      // All at once: they are checked one at a time, in turn.
      answers = await Promise.all(Array.from({ length: 8 }, () => fetch(`http://127.0.0.1:${url.searchParams.get('port')}/signed-in?state=${url.searchParams.get('state')}&code=${randomToken()}`).then((response) => response.status)))
      account.cancel()
    }
    expect(await account.signIn('github', 'x')).toBe(false)
    expect(answers.sort()).toEqual([400, 400, 400, 400, 400, 429, 429, 429])
  })
})
