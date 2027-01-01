import { describe, expect, it } from 'vitest'
import { CODE, codeFromDigest, hostPath, SECRET } from './relayProtocol'

describe('what the relay will carry', () => {
  const code = 'abcdefgh2345'
  const token = 'T0ken_x1'

  it('maps the remote’s requests and pictures onto the local server', () => {
    expect(hostPath(`/api/${code}/queue`, '', code, token)).toBe(`/api/${token}/queue`)
    expect(hostPath(`/api/${code}/events`, '?client=a&name=Mika', code, token)).toBe(`/api/${token}/events?client=a&name=Mika`)
    expect(hostPath(`/api/${code}/queue/abc-123`, '', code, token)).toBe(`/api/${token}/queue/abc-123`)
    expect(hostPath(`/api/${code}/queue/abc-123/key`, '', code, token)).toBe(`/api/${token}/queue/abc-123/key`)
    expect(hostPath('/cover/yKNxeF4KMsY', '', code, token)).toBe('/cover/yKNxeF4KMsY')
  })
  it('carries a watch party’s introductions as one more of the remote’s requests', () => {
    // The offer and the answer travel as data, like everything else; the picture and sound never come this way.
    expect(hostPath(`/api/${code}/watch`, '', code, token)).toBe(`/api/${token}/watch`)
  })
  it('carries nothing else', () => {
    // The app's own media, another party's requests, and anything trying to climb out of the path.
    for (const path of [`/r/${code}`, '/media/secret/song/backing.m4a', '/api/zzzzzzzzzzzz/queue', `/api/${token}/queue`, `/api/${code}/../../media/x`, `/api/${code}/`, `/api/${code}/queue/a/key/more`, `/r/${code}/extra`, '/cover/../media', '/', '/cover/']) {
      expect(hostPath(path, '', code, token), path).toBeNull()
    }
  })
  it('derives a well-formed code from a digest, the same one every time', () => {
    const digest = Uint8Array.from({ length: 32 }, (_, index) => index * 7)
    expect(CODE.test(codeFromDigest(digest))).toBe(true)
    expect(codeFromDigest(digest)).toBe(codeFromDigest(digest))
    expect(codeFromDigest(Uint8Array.from({ length: 32 }, () => 9))).not.toBe(codeFromDigest(digest))
  })
  it('knows a well-formed code and secret', () => {
    expect(CODE.test(code)).toBe(true)
    expect(CODE.test('ABCDEFGH2345')).toBe(false)
    expect(CODE.test('short')).toBe(false)
    expect(SECRET.test('a'.repeat(43))).toBe(true)
    expect(SECRET.test('has space '.repeat(5))).toBe(false)
  })
})
