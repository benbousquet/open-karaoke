import { afterEach, describe, expect, it, vi } from 'vitest'
import { DirectLink } from './directLink'

afterEach(() => vi.unstubAllGlobals())

describe('the phone’s end of the direct link', () => {
  it('sends nothing until a link has formed, so readings go the usual way', () => {
    const link = new DirectLink(async () => null)
    expect(link.state).toBe('off')
    expect(link.send([{ midi: 60, level: 0.5 }])).toBe(false)
  })

  it('does nothing in a browser that cannot make such a link', async () => {
    let asked = 0
    const link = new DirectLink(async () => (asked++, null))
    expect(DirectLink.possible).toBe(false) // no WebRTC where the tests run
    await link.connect()
    expect(link.state).toBe('off')
    expect(asked).toBe(0)
  })

  it('falls back when the computer has no answer, and says so', async () => {
    const closed = { link: 0, channel: 0 }
    vi.stubGlobal(
      'RTCPeerConnection',
      class {
        iceGatheringState = 'complete'
        connectionState = 'new'
        localDescription = { sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' }
        createDataChannel = () => ({ readyState: 'connecting', addEventListener: () => undefined, close: () => void closed.channel++, send: () => undefined })
        addEventListener = () => undefined
        createOffer = async () => ({})
        setLocalDescription = async () => undefined
        setRemoteDescription = async () => undefined
        close = () => void closed.link++
      },
    )
    vi.stubGlobal('window', { setTimeout: () => 0 })
    const seen: string[] = []
    let offered = ''
    const link = new DirectLink(async (offer) => ((offered = offer), null))
    link.watch((state) => seen.push(state))
    await link.connect()
    expect(offered).toContain('m=application')
    expect(seen).toEqual(['trying', 'failed'])
    expect(closed).toEqual({ link: 1, channel: 1 })
    expect(link.send([{ midi: 60, level: 0.5 }])).toBe(false)
  })
})
