import { describe, expect, it } from 'vitest'
import { leave, loadAccount, partyOf, rename, signInPath } from './account'

const account = { id: 'a1', provider: 'google', nickname: 'Mika', createdAt: '2026-12-31' }

/** A stand-in for `fetch`: answers by "METHOD path", remembers what was asked. */
function fakeFetch(answers: Record<string, [number, unknown]>) {
  const calls: string[] = []
  const request = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const asked = `${init?.method ?? 'GET'} ${String(url)}`
    calls.push(asked)
    const [status, body] = answers[asked] ?? [404, {}]
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return { calls, request }
}

describe('signing in on a phone', () => {
  it('is only offered when the page came from the relay', () => {
    expect(partyOf('abcdefgh2345')).toBe('abcdefgh2345')
    // The computer's own token, on the home network.
    expect(partyOf('Ab3_-x9Z')).toBeNull()
  })

  it('stays on the relay’s own address and comes back to this party', () => {
    expect(signInPath('github', 'abcdefgh2345')).toBe('/auth/github/start?party=abcdefgh2345')
  })

  it('learns what is on offer and who is signed in', async () => {
    const signedIn = fakeFetch({ 'GET /auth/providers': [200, { providers: ['google', 'github', 'nonsense'] }], 'GET /account': [200, { account }] })
    expect(await loadAccount(signedIn.request)).toEqual({ providers: ['github', 'google'], account })
    const signedOut = fakeFetch({ 'GET /auth/providers': [200, { providers: ['github'] }], 'GET /account': [401, { error: 'Not signed in' }] })
    expect(await loadAccount(signedOut.request)).toEqual({ providers: ['github'], account: null })
  })

  it('asks nothing more when accounts are not switched on, and survives being offline', async () => {
    const off = fakeFetch({ 'GET /auth/providers': [200, { providers: [] }] })
    expect(await loadAccount(off.request)).toEqual({ providers: [], account: null })
    expect(off.calls).toEqual(['GET /auth/providers'])
    const offline = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await loadAccount(offline)).toEqual({ providers: [], account: null })
    expect(await rename('x', offline)).toBeNull()
    expect(await leave('delete', offline)).toBe(false)
  })

  it('renames, signs out and deletes', async () => {
    const relay = fakeFetch({ 'PATCH /account': [200, { account: { ...account, nickname: 'Mika K' } }], 'POST /auth/signout': [200, { ok: true }], 'DELETE /account': [429, { error: 'Too many' }] })
    expect((await rename('Mika K', relay.request))?.nickname).toBe('Mika K')
    expect(await leave('signOut', relay.request)).toBe(true)
    expect(await leave('delete', relay.request)).toBe(false)
  })
})
