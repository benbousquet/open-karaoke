import { describe, expect, it } from 'vitest'
import { encodeWav, readWavHeader } from './wav'

describe('encodeWav', () => {
  it('writes a header any player understands, and the samples after it', () => {
    const wav = encodeWav([Float32Array.of(0, 0.5, -0.5, 1)], 48000)
    const view = new DataView(wav)
    expect(String.fromCharCode(...new Uint8Array(wav, 0, 4))).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8)
    expect(wav.byteLength).toBe(44 + 8)
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)]).toEqual([0, 16384, -16383, 32767])
  })
  it('weaves two channels together, left then right', () => {
    const wav = encodeWav([Float32Array.of(1, 1), Float32Array.of(-1, -1)], 44100)
    const view = new DataView(wav)
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([32767, -32767, 32767])
  })
  it('holds sound that is too loud at full scale instead of wrapping round', () => {
    const view = new DataView(encodeWav([Float32Array.of(3, -3)], 48000))
    expect([view.getInt16(44, true), view.getInt16(46, true)]).toEqual([32767, -32767])
  })
})

describe('readWavHeader', () => {
  it('reads back what was written', () => {
    expect(readWavHeader(encodeWav([new Float32Array(48000), new Float32Array(48000)], 48000))).toEqual({ channels: 2, sampleRate: 48000, seconds: 1 })
    expect(readWavHeader(new Uint8Array(encodeWav([new Float32Array(22050)], 44100)))).toEqual({ channels: 1, sampleRate: 44100, seconds: 0.5 })
  })
  it('refuses anything that is not such a file', () => {
    expect(readWavHeader(new ArrayBuffer(10))).toBeNull()
    expect(readWavHeader(new TextEncoder().encode('x'.repeat(100)))).toBeNull()
    const cut = encodeWav([new Float32Array(100)], 48000).slice(0, 60)
    expect(readWavHeader(cut)).toBeNull()
  })
})
