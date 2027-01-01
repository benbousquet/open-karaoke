import { describe, expect, it } from 'vitest'
import {
  micShare,
  partyAllowsMonitor,
  bufferDelay,
  changeViewer,
  cleanIceServers,
  DelayMeter,
  estimatedDelay,
  frameDelay,
  fromHost,
  fromViewer,
  hasTurn,
  isWatchOffer,
  MAX_DELAY_MS,
  MAX_VIEWERS,
  MAX_WATCH_DESCRIPTION,
  MAX_WATCH_MESSAGE,
  musicSound,
  refusalFor,
  spread,
  viewerName,
  watchKeyFrom,
  watchLink,
  watchRequest,
  withoutViewer,
  withViewer,
  type Viewer,
} from './watchParty'

const KEY = 'abcDEF123_-abcDEF123_-'
const offer = (...extra: string[]): string =>
  ['v=0', 'o=- 46117 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1', 'a=recvonly', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=rtpmap:96 VP8/90000', 'a=recvonly', ...extra, ''].join('\r\n')
const viewer = (id: string, more: Partial<Viewer> = {}): Viewer => ({ id, name: id, state: 'watching', delayMs: null, approximate: false, ...more })

describe('the link to a watch party', () => {
  it('is the remote’s address with the key after the #, and the key can be read back', () => {
    const link = watchLink('https://relay.example/r/abcdefghijkl', KEY)
    expect(link).toBe(`https://relay.example/r/abcdefghijkl#watch=${KEY}`)
    expect(watchKeyFrom(new URL(link).hash)).toBe(KEY)
  })

  it('has no key when the page was opened any other way', () => {
    expect(watchKeyFrom('')).toBeNull()
    expect(watchKeyFrom('#mic')).toBeNull()
    expect(watchKeyFrom('#watch=short')).toBeNull()
    expect(watchKeyFrom(`#watch=${KEY}&x=1`)).toBeNull()
    expect(watchKeyFrom('#watch=<script>alert(1)</script>')).toBeNull()
  })
})

describe('an offer to watch', () => {
  it('is accepted when it only asks to receive', () => {
    expect(isWatchOffer(offer())).toBe(true)
  })

  it('is refused when it would send, asks for nothing, is too long, or is not a description', () => {
    expect(isWatchOffer(offer().replace('a=recvonly', 'a=sendrecv'))).toBe(false)
    expect(isWatchOffer(offer('a=sendonly'))).toBe(false)
    // A section that says nothing about direction means "both ways", whatever the other sections say.
    expect(isWatchOffer(offer('m=video 9 UDP/TLS/RTP/SAVPF 97', 'a=rtpmap:97 VP8/90000'))).toBe(false)
    expect(isWatchOffer(['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=recvonly', 'm=video 9 UDP/TLS/RTP/SAVPF 96', ''].join('\r\n'))).toBe(false)
    expect(isWatchOffer(['v=0', 'a=recvonly', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', ''].join('\r\n'))).toBe(false)
    // Asking for nothing at all is not an offer to watch; a section switched off beside one that asks is fine.
    expect(isWatchOffer(['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=inactive', ''].join('\r\n'))).toBe(false)
    expect(isWatchOffer(offer('m=video 9 UDP/TLS/RTP/SAVPF 97', 'a=inactive'))).toBe(true)
    expect(isWatchOffer(['v=0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'a=recvonly', ''].join('\r\n'))).toBe(false)
    expect(isWatchOffer(offer('a=x:' + 'y'.repeat(MAX_WATCH_DESCRIPTION)))).toBe(false)
    expect(isWatchOffer('hello')).toBe(false)
    expect(isWatchOffer(null)).toBe(false)
  })
})

describe('a viewer’s request', () => {
  it('is read when it is well formed', () => {
    expect(watchRequest({ t: 'hello', key: KEY })).toEqual({ t: 'hello', key: KEY })
    expect(watchRequest({ t: 'bye', key: KEY, extra: 1 })).toEqual({ t: 'bye', key: KEY })
    expect(watchRequest({ t: 'offer', key: KEY, name: '  Mika\n ', sdp: offer() })).toEqual({ t: 'offer', key: KEY, name: 'Mika', sdp: offer() })
  })

  it('is refused without a proper key, a known kind, or a proper offer', () => {
    expect(watchRequest({ t: 'hello' })).toBeNull()
    expect(watchRequest({ t: 'hello', key: 'no' })).toBeNull()
    expect(watchRequest({ t: 'dance', key: KEY })).toBeNull()
    expect(watchRequest({ t: 'offer', key: KEY, sdp: 'v=0' })).toBeNull()
    expect(watchRequest(null)).toBeNull()
    expect(watchRequest('hello')).toBeNull()
  })

  it('keeps a name short and free of control characters', () => {
    expect(viewerName('x'.repeat(100))).toHaveLength(24)
    expect(viewerName('a\u0000b\u001fc\u007f')).toBe('abc')
    expect(viewerName(42)).toBe('')
  })
})

describe('sound set up for music', () => {
  it('asks for two channels and a higher rate on the music codec only', () => {
    const tuned = musicSound(offer())
    expect(tuned).toContain('a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=128000')
    expect(tuned).toContain('a=rtpmap:96 VP8/90000')
  })

  it('changes nothing the second time, and nothing where there is no such codec', () => {
    expect(musicSound(musicSound(offer()))).toBe(musicSound(offer()))
    const plain = ['v=0', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=fmtp:96 x=1', ''].join('\r\n')
    expect(musicSound(plain)).toBe(plain)
  })
})

describe('servers that help two ends find each other', () => {
  it('keeps STUN and TURN addresses and drops everything else', () => {
    expect(
      cleanIceServers([
        { urls: 'stun:stun.example.com:3478' },
        { urls: ['turn:turn.example.com:3478?transport=udp', 'https://evil.example/'], username: 'u', credential: 'c' },
        { urls: 'javascript:alert(1)' },
        null,
        'stun:bare.example',
      ]),
    ).toEqual([{ urls: ['stun:stun.example.com:3478'] }, { urls: ['turn:turn.example.com:3478?transport=udp'], username: 'u', credential: 'c' }])
    expect(cleanIceServers('stun:x')).toEqual([])
    expect(cleanIceServers(Array.from({ length: 20 }, () => ({ urls: 'stun:a.example:1' })))).toHaveLength(4)
  })

  it('knows whether any of them can carry the stream', () => {
    expect(hasTurn([{ urls: ['stun:a.example:1'] }])).toBe(false)
    expect(hasTurn([{ urls: ['stun:a.example:1'] }, { urls: ['turns:b.example:443'] }])).toBe(true)
  })
})

describe('the list of viewers', () => {
  it('lets a newcomer in until the party is full, and a returning viewer always', () => {
    const full = Array.from({ length: MAX_VIEWERS }, (_, index) => viewer(`v${index}`))
    expect(refusalFor([], new Set(), 'new')).toBeNull()
    expect(refusalFor(full, new Set(), 'new')).toBe('full')
    expect(refusalFor(full, new Set(), 'v3')).toBeNull()
  })

  it('keeps out a viewer the host removed, and one with no id', () => {
    expect(refusalFor([], new Set(['gone']), 'gone')).toBe('removed')
    expect(refusalFor([], new Set(), '')).toBe('busy')
  })

  it('adds, replaces, changes and removes', () => {
    let list = withViewer([], viewer('a'))
    list = withViewer(list, viewer('b'))
    list = withViewer(list, viewer('a', { name: 'Anna', state: 'connecting' }))
    expect(list.map((each) => each.name)).toEqual(['Anna', 'b'])
    list = changeViewer(list, 'b', { delayMs: 180 })
    expect(list[1].delayMs).toBe(180)
    expect(changeViewer(list, 'nobody', { delayMs: 1 })).toEqual(list)
    expect(withoutViewer(list, 'a').map((each) => each.id)).toEqual(['b'])
  })
})

describe('messages beside the picture', () => {
  it('reads a viewer’s delay, kept within bounds', () => {
    expect(fromViewer('{"t":"delay","ms":182.6,"approx":false}')).toEqual({ t: 'delay', ms: 183, approx: false })
    expect(fromViewer('{"t":"delay","ms":-5,"approx":true}')).toEqual({ t: 'delay', ms: 0, approx: true })
    expect(fromViewer('{"t":"delay","ms":1e9}')).toEqual({ t: 'delay', ms: MAX_DELAY_MS, approx: false })
  })

  it('ignores anything else from a viewer', () => {
    expect(fromViewer('{"t":"delay","ms":"soon"}')).toBeNull()
    expect(fromViewer('{"t":"bye"}')).toBeNull()
    expect(fromViewer('not json')).toBeNull()
    expect(fromViewer('[1]')).toBeNull()
    expect(fromViewer(new ArrayBuffer(4))).toBeNull()
    expect(fromViewer(`{"t":"delay","ms":1,"pad":"${'x'.repeat(MAX_WATCH_MESSAGE)}"}`)).toBeNull()
  })

  it('reads the host’s goodbye', () => {
    expect(fromHost('{"t":"bye","why":"removed"}')).toEqual({ t: 'bye', why: 'removed' })
    expect(fromHost('{"t":"bye","why":"whatever"}')).toEqual({ t: 'bye', why: 'ended' })
    expect(fromHost('{"t":"delay","ms":1}')).toBeNull()
  })
})

describe('how late a viewer is', () => {
  it('is the time from capture to screen for a frame', () => {
    expect(frameDelay({ captureTime: 1000, expectedDisplayTime: 1180 })).toBe(180)
  })

  it('is unknown when the browser does not say, or says something impossible', () => {
    expect(frameDelay({ expectedDisplayTime: 1180 })).toBeNull()
    expect(frameDelay({ captureTime: 2000, expectedDisplayTime: 1180 })).toBeNull()
    expect(frameDelay({ captureTime: 0, expectedDisplayTime: MAX_DELAY_MS + 1 })).toBeNull()
    expect(frameDelay({ captureTime: NaN, expectedDisplayTime: 5 })).toBeNull()
  })

  it('can be estimated from the wait in the buffer and the round trip', () => {
    expect(bufferDelay({ jitterBufferDelay: 10, jitterBufferEmittedCount: 100 }, { jitterBufferDelay: 13, jitterBufferEmittedCount: 130 })).toBeCloseTo(100)
    expect(bufferDelay({ jitterBufferDelay: 10, jitterBufferEmittedCount: 100 }, { jitterBufferDelay: 10, jitterBufferEmittedCount: 100 })).toBeNull()
    expect(estimatedDelay(60, 100)).toBe(130)
    expect(estimatedDelay(null, 100)).toBe(100)
    expect(estimatedDelay(null, null)).toBeNull()
  })

  it('is steadied by taking the middle of the latest readings', () => {
    const meter = new DelayMeter(5)
    expect(meter.value).toBeNull()
    for (const ms of [180, 182, 900, 179, 181]) meter.add(ms)
    expect(meter.value).toBe(181)
    meter.add(null)
    meter.add(NaN)
    expect(meter.value).toBe(181)
    // Old readings fall away: a real change shows.
    for (const ms of [300, 300, 300, 300]) meter.add(ms)
    expect(meter.value).toBe(300)
    meter.clear()
    expect(meter.value).toBeNull()
  })

  it('is compared across viewers as the gap between the first and the last', () => {
    expect(spread([viewer('a', { delayMs: 150 }), viewer('b', { delayMs: 210 }), viewer('c')])).toBe(60)
    expect(spread([viewer('a', { delayMs: 150 }), viewer('c')])).toBeNull()
    expect(spread([])).toBeNull()
  })
})

describe('the microphones in a party’s sound', () => {
  it('are added unless the app is already playing the voices itself', () => {
    expect(micShare(false)).toBe(1)
    expect(micShare(true)).toBe(0)
  })
})

describe('hearing yourself during a party', () => {
  it('is up to the singer when no party is on', () => {
    expect(partyAllowsMonitor(false, false)).toBe(true)
  })
  it('is held back while a party is on without the microphones, since viewers hear all the app plays', () => {
    expect(partyAllowsMonitor(true, false)).toBe(false)
  })
  it('is allowed once the host has chosen to send the voices', () => {
    expect(partyAllowsMonitor(true, true)).toBe(true)
  })
})
