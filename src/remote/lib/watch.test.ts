import { afterEach, describe, expect, it, vi } from 'vitest'
import { askWatch, Watcher, type Asked } from './watch'

afterEach(() => vi.unstubAllGlobals())

const KEY = 'abcDEF123_-abcDEF123_-'
const OFFER = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10', 'a=recvonly', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=recvonly', ''].join('\r\n')

/** A stand-in for the browser's end of a link: it records what was asked of it and never connects. */
function stubPeer(seen: { directions: string[]; closed: number; servers: unknown }) {
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      iceGatheringState = 'complete'
      connectionState = 'new'
      localDescription: { sdp: string } | null = null
      constructor(setup: { iceServers: unknown }) {
        seen.servers = setup.iceServers
      }
      addTransceiver = (_kind: string, { direction }: { direction: string }) => void seen.directions.push(direction)
      createDataChannel = () => ({ readyState: 'connecting', addEventListener: () => undefined, close: () => undefined, send: () => undefined })
      addEventListener = () => undefined
      createOffer = async () => ({ sdp: OFFER })
      setLocalDescription = async (description: { sdp: string }) => void (this.localDescription = description)
      setRemoteDescription = async () => undefined
      close = () => void seen.closed++
    },
  )
  vi.stubGlobal('window', { setTimeout: () => 0 })
}

/** Lets the promises a watcher is waiting on run. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

describe('the viewer’s end of a watch party', () => {
  it('says so in a browser that cannot receive a stream, and asks nothing', async () => {
    let asked = 0
    const watcher = new Watcher(async () => (asked++, { ok: true, data: {} }))
    expect(Watcher.possible).toBe(false) // no WebRTC where the tests run
    expect(watcher.read().state).toBe('unsupported')
    watcher.join()
    await settle()
    expect(asked).toBe(0)
  })

  it('does nothing until the viewer chooses to watch', () => {
    stubPeer({ directions: [], closed: 0, servers: null })
    let asked = 0
    const watcher = new Watcher(async () => (asked++, { ok: true, data: {} }))
    expect(watcher.read().state).toBe('idle')
    expect(asked).toBe(0)
  })

  it('offers only to receive, with sound set up for music, using only the servers it may', async () => {
    const seen = { directions: [] as string[], closed: 0, servers: null as unknown }
    stubPeer(seen)
    const asks: Record<string, unknown>[] = []
    const watcher = new Watcher(async (request): Promise<Asked> => {
      asks.push(request)
      if (request.t === 'hello') return { ok: true, data: { servers: [{ urls: 'stun:stun.example:3478' }, { urls: 'https://evil.example' }] } }
      return { ok: true, data: { sdp: 'v=0\r\n' } }
    })
    watcher.name = () => 'Mika'
    watcher.join()
    await settle()
    expect(seen.servers).toEqual([{ urls: ['stun:stun.example:3478'] }])
    expect(seen.directions).toEqual(['recvonly', 'recvonly'])
    expect(asks.map((ask) => ask.t)).toEqual(['hello', 'offer'])
    expect(asks[1].name).toBe('Mika')
    expect(asks[1].sdp).toContain('stereo=1')
    // Answered, and waiting for the link to form.
    expect(watcher.read().state).toBe('connecting')
  })

  for (const refused of ['over', 'full', 'removed'] as const) {
    it(`stops and says why when the host’s computer answers "${refused}"`, async () => {
      const seen = { directions: [] as string[], closed: 0, servers: null as unknown }
      stubPeer(seen)
      let asked = 0
      const watcher = new Watcher(async () => (asked++, { ok: false, data: { refused } }))
      watcher.join()
      await settle()
      expect(watcher.read().state).toBe(refused)
      expect(asked).toBe(1) // and does not keep asking
    })
  }

  it('tells the host’s computer when it leaves, and only if it had asked to watch', async () => {
    stubPeer({ directions: [], closed: 0, servers: null })
    const asks: string[] = []
    const watcher = new Watcher(async (request) => (asks.push(request.t), request.t === 'hello' ? { ok: true, data: {} } : { ok: true, data: { sdp: 'v=0\r\n' } }))
    watcher.leave()
    expect(asks).toEqual([])
    watcher.join()
    await settle()
    watcher.leave()
    await settle()
    expect(asks).toEqual(['hello', 'offer', 'bye'])
    expect(watcher.read().state).toBe('idle')
  })
})

describe('a request to watch', () => {
  it('carries the party’s key in its body and says which browser it is from', async () => {
    const sent: { url: string; init: RequestInit }[] = []
    const ask = askWatch('abcdefgh2345', 'client-1', KEY, (async (url: string, init: RequestInit) => {
      sent.push({ url, init })
      return new Response('{"refused":"over"}', { status: 410 })
    }) as typeof fetch)
    expect(await ask({ t: 'hello' })).toEqual({ ok: false, data: { refused: 'over' } })
    expect(sent[0].url).toBe('/api/abcdefgh2345/watch')
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ t: 'hello', key: KEY })
    expect((sent[0].init.headers as Record<string, string>)['X-Client']).toBe('client-1')
    // The key is never part of the address, where a server would log it.
    expect(sent[0].url).not.toContain(KEY)
  })
})
