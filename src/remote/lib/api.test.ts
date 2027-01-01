import { describe, expect, it } from 'vitest'
import { apiPath, coverPath, createSend, eventsPath, httpsAddress, thumbnailUrl, tokenFrom } from './api'

/** A stand-in for `fetch` that remembers what it was asked and answers as told. */
function fakeFetch(status: number, body: string) {
  const calls: { url: string; init: RequestInit }[] = []
  const request = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return new Response(body, { status })
  }) as typeof fetch
  return { calls, request }
}

describe('the remote’s addresses', () => {
  it('takes the token from the page’s own address', () => {
    expect(tokenFrom('/r/Ab3_-x9Z')).toBe('Ab3_-x9Z')
    expect(tokenFrom('/r/KARA42/')).toBe('KARA42')
    expect(tokenFrom('/')).toBe('')
  })

  it('stays on the address the page was loaded from', () => {
    // Through the cloud relay the page is not served by the computer itself,
    // and only /r/, /api/ and /cover/ are carried: nothing may name a host.
    for (const path of [apiPath('tok', 'library?q='), eventsPath('tok', 'c', 'n'), coverPath('song1')]) {
      expect(path.startsWith('/')).toBe(true)
      expect(path.startsWith('//')).toBe(false)
    }
    expect(apiPath('tok', 'queue/q1/move')).toBe('/api/tok/queue/q1/move')
    expect(coverPath('song1')).toBe('/cover/song1')
  })

  it('names the phone and its singer on the live connection', () => {
    expect(eventsPath('tok', '1-2-3-4', 'Mika & 美香')).toBe('/api/tok/events?client=1-2-3-4&name=Mika%20%26%20%E7%BE%8E%E9%A6%99')
    expect(eventsPath('tok', '1-2-3-4', '')).toBe('/api/tok/events?client=1-2-3-4&name=')
  })

  it('asks YouTube for a video’s picture', () => {
    expect(thumbnailUrl('dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg')
  })
})

describe('sending a request', () => {
  it('says which phone it is from, every time', async () => {
    const { calls, request } = fakeFetch(200, '{"ok":true}')
    const send = createSend('tok', '1-2-3-4', () => 'failed', request)
    await send('GET', 'library?q=')
    await send('POST', 'control', { action: 'toggle' })
    await send('DELETE', 'queue/q1')
    expect(calls.map((call) => call.url)).toEqual(['/api/tok/library?q=', '/api/tok/control', '/api/tok/queue/q1'])
    for (const call of calls) expect(new Headers(call.init.headers).get('X-Client')).toBe('1-2-3-4')
    expect(calls.map((call) => call.init.method)).toEqual(['GET', 'POST', 'DELETE'])
    expect(calls[0].init.body).toBeUndefined()
    expect(calls[1].init.body).toBe('{"action":"toggle"}')
  })

  it('gives back what the computer answered', async () => {
    const send = createSend('tok', 'c', () => 'failed', fakeFetch(200, '{"id":"q7"}').request)
    expect(await send('POST', 'queue', { songId: 's' })).toEqual({ id: 'q7' })
  })

  it('fails with the computer’s own reason', async () => {
    const send = createSend('tok', 'c', () => 'failed', fakeFetch(403, '{"error":"Not yours to remove"}').request)
    await expect(send('DELETE', 'queue/q1')).rejects.toThrow('Not yours to remove')
  })

  it('fails with the remote’s own words when the computer gave no reason', async () => {
    const send = createSend('tok', 'c', () => 'That didn’t work. Try again.', fakeFetch(502, '<html>Bad gateway</html>').request)
    await expect(send('GET', 'library?q=')).rejects.toThrow('That didn’t work. Try again.')
  })
})

describe('the secure address the computer sends', () => {
  it('is used when it is a real https address', () => {
    expect(httpsAddress('https://192.168.1.50:4748/r/tok')).toBe('https://192.168.1.50:4748/r/tok')
  })

  it('is never made into a link otherwise', () => {
    expect(httpsAddress('javascript:alert(1)')).toBeNull()
    expect(httpsAddress('http://192.168.1.50:4747/r/tok')).toBeNull()
    expect(httpsAddress('data:text/html,<script>1</script>')).toBeNull()
    expect(httpsAddress('not an address')).toBeNull()
    expect(httpsAddress(null)).toBeNull()
    expect(httpsAddress('')).toBeNull()
  })
})
