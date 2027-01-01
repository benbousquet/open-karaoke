import { describe, expect, it } from 'vitest'
import { base64url, CHALLENGE, cleanNickname, cookie, fromBase64url, idTokenSubject, isProvider, jwtClaims, LIMITS, limitWindow, networkOf, pkceChallenge, providerUser, randomToken, returnAddress, sameSecret, setCookie, sha256Hex, signInTarget, startingNickname, TOKEN } from './account'

const jwt = (claims: unknown) => `${base64url(new TextEncoder().encode('{"alg":"none"}'))}.${base64url(new TextEncoder().encode(JSON.stringify(claims)))}.sig`

describe('encodings and secrets', () => {
  it('round-trips base64url without padding', () => {
    for (const length of [0, 1, 2, 3, 31, 32, 33]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 251) % 256)
      const text = base64url(bytes)
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/)
      expect([...fromBase64url(text)]).toEqual([...bytes])
    }
  })

  it('makes tokens that are long, different, and of the shape that is looked up', () => {
    const one = randomToken()
    expect(one).toMatch(TOKEN)
    expect(randomToken()).not.toBe(one)
    expect(TOKEN.test('short')).toBe(false)
    expect(TOKEN.test(one + 'x')).toBe(false)
  })

  it('hashes as SHA-256 and makes the PKCE challenge of RFC 7636', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    // The example in RFC 7636, appendix B.
    const challenge = await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    expect(challenge).toMatch(CHALLENGE)
  })

  it('compares secrets', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('abc', 'abcd')).toBe(false)
  })
})

describe('nicknames', () => {
  it('keeps what was typed, tidied', () => {
    expect(cleanNickname('  Mika   K  ')).toBe('Mika K')
    expect(cleanNickname('ミカ')).toBe('ミカ')
    expect(cleanNickname('a'.repeat(40))).toBe('a'.repeat(24))
    // Counted in characters, not code units: an emoji is one.
    expect(Array.from(cleanNickname('🎤'.repeat(30))!)).toHaveLength(24)
  })

  it('drops what cannot be seen, and refuses a name with nothing in it', () => {
    expect(cleanNickname('Mi\u202eka\u200b\n')).toBe('Mika')
    expect(cleanNickname('\u200b \u202e')).toBeNull()
    expect(cleanNickname('')).toBeNull()
    expect(cleanNickname(42)).toBeNull()
  })

  it('starts an account with a name that says nothing about the person', () => {
    expect(startingNickname(0)).toBe('Singer 1000')
    expect(startingNickname(0.99999)).toBe('Singer 9999')
  })
})

describe('cookies', () => {
  it('reads one cookie among several', () => {
    expect(cookie('party=abc; __Host-session=tok; x=1', '__Host-session')).toBe('tok')
    expect(cookie('xparty=1; party=2', 'party')).toBe('2')
    expect(cookie('party=abc', 'session')).toBeNull()
    expect(cookie(null, 'session')).toBeNull()
  })

  it('writes cookies scripts cannot read, and removes them', () => {
    expect(setCookie('__Host-session', 'tok', 60)).toBe('__Host-session=tok; Path=/; Max-Age=60; Secure; HttpOnly; SameSite=Lax')
    expect(setCookie('__Host-session', 'tok', 0)).toBe('__Host-session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax')
  })
})

describe('where a sign-in returns to', () => {
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
  const state = 'st4te-st4te-st4te-st4te-st4te-st4te-st4te-s'
  const target = (query: string) => signInTarget(new URLSearchParams(query.includes('port=') ? `${query}&state=${state}` : query))

  it('takes the app on this computer, or a phone at its party', () => {
    expect(target(`port=51234&challenge=${challenge}`)).toEqual({ kind: 'app', port: 51234, challenge, state })
    // Without the app's own mark it is not a sign-in the app started.
    expect(signInTarget(new URLSearchParams(`port=51234&challenge=${challenge}`))).toBeNull()
    expect(signInTarget(new URLSearchParams(`port=51234&challenge=${challenge}&state=short`))).toBeNull()
    expect(target('party=abcdefgh2345')).toEqual({ kind: 'phone', party: 'abcdefgh2345' })
  })

  it('refuses anything else', () => {
    expect(target('')).toBeNull()
    expect(target(`port=80&challenge=${challenge}`)).toBeNull()
    expect(target(`port=70000&challenge=${challenge}`)).toBeNull()
    expect(target(`port=5123.4&challenge=${challenge}`)).toBeNull()
    expect(target(`port=51234@evil.example&challenge=${challenge}`)).toBeNull()
    expect(target('port=51234&challenge=short')).toBeNull()
    expect(target('party=../../evil')).toBeNull()
    expect(target('party=ABCDEFGH2345')).toBeNull()
    expect(target(`party=abcdefgh2345&port=51234&challenge=${challenge}`)).toBeNull()
  })

  it('only ever returns to this computer or to the relay itself', () => {
    expect(returnAddress({ kind: 'app', port: 51234, challenge, state }, 'code')).toBe(`http://127.0.0.1:51234/signed-in?state=${state}&code=code`)
    expect(returnAddress({ kind: 'phone', party: 'abcdefgh2345' }, 'code')).toBe('/r/abcdefgh2345')
  })
})

describe('what a provider says', () => {
  const expectations = { issuers: ['https://accounts.google.com'], audience: 'client-1', nonce: 'n-1', now: 1_000_000 }
  const good = { iss: 'https://accounts.google.com', aud: 'client-1', exp: 2000, sub: '1234567890', nonce: 'n-1' }

  it('reads the claims of a token, and nothing from a broken one', () => {
    expect(jwtClaims(jwt(good))).toEqual(good)
    expect(jwtClaims('a.b')).toBeNull()
    expect(jwtClaims('a.!!!.c')).toBeNull()
    expect(jwtClaims(jwt([1]))).toBeNull()
    expect(jwtClaims(undefined)).toBeNull()
  })

  it('names the person when the token is for this sign-in', () => {
    expect(idTokenSubject(good, expectations)).toBe('1234567890')
    expect(idTokenSubject({ ...good, aud: ['client-1'] }, expectations)).toBe('1234567890')
  })

  it('refuses a token from elsewhere, for another app, for another sign-in, or run out', () => {
    expect(idTokenSubject({ ...good, iss: 'https://evil.example' }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, aud: 'client-2' }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, aud: ['client-1', 'client-2'] }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, nonce: 'n-2' }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, nonce: undefined }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, exp: 999 }, expectations)).toBeNull()
    expect(idTokenSubject({ ...good, sub: '' }, expectations)).toBeNull()
    expect(idTokenSubject(null, expectations)).toBeNull()
  })

  it('keeps a provider’s id only if it is short and plain', () => {
    expect(providerUser(583231)).toBe('583231')
    expect(providerUser('001234.abcdef.5678')).toBe('001234.abcdef.5678')
    expect(providerUser('with space')).toBeNull()
    expect(providerUser('x'.repeat(256))).toBeNull()
    expect(providerUser(1.5)).toBeNull()
    expect(providerUser(null)).toBeNull()
  })

  it('knows its providers', () => {
    expect(isProvider('github')).toBe(true)
    expect(isProvider('myspace')).toBe(false)
  })
})

describe('rate limits', () => {
  it('counts in fixed windows', () => {
    const limit = LIMITS.signIn
    const first = limitWindow(limit, 1_200_000_000)
    expect(first).toEqual({ start: 1_200_000, end: 1_200_600 })
    expect(limitWindow(limit, 1_200_599_999)).toEqual(first)
    expect(limitWindow(limit, 1_200_600_000).start).toBe(1_200_600)
  })

  it('counts a whole IPv6 range as one network, and an IPv4 address as itself', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7')
    expect(networkOf('2001:db8:12:3400:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:12:3400::/64')
    expect(networkOf('2001:0DB8:0012:3400::1')).toBe('2001:db8:12:3400::/64')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkOf('::1')).toBe('0:0:0:0::/64')
    expect(networkOf('2001:db8:12:3400:1::2')).toBe(networkOf('2001:db8:12:3400:ffff::9'))
    expect(networkOf('2001:db8:12:3401::2')).not.toBe(networkOf('2001:db8:12:3400::2'))
  })
})
