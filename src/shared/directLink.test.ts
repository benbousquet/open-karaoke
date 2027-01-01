import { describe, expect, it } from 'vitest'
import { candidateCount, cleanReadings, isDataOffer, isLocalAddress, localCandidatesOnly, MAX_DESCRIPTION, readingsFrom, withoutAddresses } from './directLink'

const candidate = (address: string, kind = 'host'): string => `a=candidate:1 1 udp 2113937151 ${address} 54321 typ ${kind} generation 0`
const description = (...extra: string[]): string =>
  ['v=0', 'o=- 46117 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 192.168.1.50', 'a=ice-ufrag:abcd', 'a=ice-pwd:0123456789abcdef01234567', 'a=fingerprint:sha-256 AA:BB', 'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', ...extra, ''].join('\r\n')

describe('an offer of a direct link', () => {
  it('is accepted when it offers a data channel and nothing else', () => {
    expect(isDataOffer(description())).toBe(true)
  })

  it('is refused when it asks for sound or video, is too long, or is not a description at all', () => {
    expect(isDataOffer(description().replace('m=application', 'm=audio'))).toBe(false)
    expect(isDataOffer(description() + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n')).toBe(false)
    expect(isDataOffer(description('a=x:' + 'y'.repeat(MAX_DESCRIPTION)))).toBe(false)
    expect(isDataOffer('hello')).toBe(false)
    expect(isDataOffer({ sdp: description() })).toBe(false)
    expect(isDataOffer(null)).toBe(false)
  })
})

describe('an address on a local network', () => {
  it('is a private or link-local address', () => {
    for (const address of ['192.168.1.50', '10.0.0.7', '172.16.0.1', '172.31.255.254', '169.254.10.1', '100.122.43.77', 'fe80::1c2b:3a4d', 'fd12:3456:789a::1']) expect(isLocalAddress(address), address).toBe(true)
  })

  it('is the made-up name a browser hides its address behind', () => {
    expect(isLocalAddress('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.local')).toBe(true)
  })

  it('is nothing on the internet, and nothing that only looks like an address', () => {
    for (const address of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.1.1', '100.128.0.1', '2606:4700::1111', 'example.com', 'evil.local.example.com', 'a.b.local', '999.168.1.1', '192.168.1', ''])
      expect(isLocalAddress(address), address).toBe(false)
  })
})

describe('the addresses in an offer', () => {
  const offer = description(candidate('192.168.1.23'), candidate('203.0.113.9', 'srflx'), candidate('0a1b2c3d-0000-4000-8000-123456789abc.local'), 'a=end-of-candidates')

  it('are kept only where they are on a local network', () => {
    const kept = localCandidatesOnly(offer)
    expect(candidateCount(offer)).toBe(3)
    expect(candidateCount(kept)).toBe(2)
    expect(kept).not.toContain('203.0.113.9')
    expect(kept).toContain('a=ice-ufrag:abcd') // everything else is untouched
  })
})

describe('the computer’s answer', () => {
  const answer = description(candidate('192.168.1.50'), candidate('fd12:3456:789a::50'), 'a=end-of-candidates')

  it('says nothing of where the computer is', () => {
    const sent = withoutAddresses(answer)
    expect(candidateCount(sent)).toBe(0)
    expect(sent).not.toContain('192.168.1.50')
    expect(sent).not.toContain('fd12')
    expect(sent).toContain('c=IN IP4 0.0.0.0')
  })

  it('still carries what the phone needs to know it is talking to the computer', () => {
    const sent = withoutAddresses(answer)
    for (const needed of ['a=ice-ufrag:abcd', 'a=ice-pwd:0123456789abcdef01234567', 'a=fingerprint:sha-256 AA:BB', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel']) expect(sent).toContain(needed)
  })
})

describe('readings sent down the link', () => {
  it('are read from a list', () => {
    expect(readingsFrom('[{"midi":60.2,"level":0.5},{"midi":null,"level":0}]')).toEqual([{ midi: 60.2, level: 0.5 }, { midi: null, level: 0 }])
  })

  it('are kept within range, whatever was sent', () => {
    expect(cleanReadings([{ midi: 500, level: 9 }, { midi: 'x', level: -1 }, null, 'nonsense', { midi: 60, level: 0.3, extra: '<script>' }])).toEqual([
      { midi: null, level: 1 },
      { midi: null, level: 0 },
      { midi: null, level: 0 },
      { midi: null, level: 0 },
      { midi: 60, level: 0.3 },
    ])
  })

  it('are never more than twenty at once', () => {
    expect(cleanReadings(Array.from({ length: 500 }, () => ({ midi: 60, level: 0.5 })))).toHaveLength(20)
  })

  it('are refused when the message is not a list, not JSON, not text, or too long', () => {
    expect(readingsFrom('{"readings":[]}')).toBeNull()
    expect(readingsFrom('[oops')).toBeNull()
    expect(readingsFrom(new ArrayBuffer(8))).toBeNull()
    expect(readingsFrom('[' + ' '.repeat(5000) + ']')).toBeNull()
  })
})
