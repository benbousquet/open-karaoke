import { describe, expect, it } from 'vitest'
import { detectPitch, halve } from './yin'

const RATE = 24000

function tone(hz: number, harmonics: number[] = [1], length = 2048, rate = RATE): Float32Array {
  const samples = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    harmonics.forEach((gain, index) => {
      samples[i] += gain * 0.3 * Math.sin((2 * Math.PI * hz * (index + 1) * i) / rate)
    })
  }
  return samples
}

describe('detectPitch', () => {
  it.each([98, 130.81, 220, 329.63, 440, 880])('finds a %d Hz sine', (hz) => {
    const reading = detectPitch(tone(hz), RATE)
    expect(reading).not.toBeNull()
    expect(Math.abs(1200 * Math.log2(reading!.hz / hz))).toBeLessThan(10) // within 10 cents
  })

  it('finds the fundamental of a voice-like tone, not an overtone', () => {
    const reading = detectPitch(tone(196, [0.4, 1, 0.8, 0.5, 0.3]), RATE)
    expect(reading!.hz).toBeCloseTo(196, 0)
  })

  it('hears nothing in silence or quiet hiss', () => {
    expect(detectPitch(new Float32Array(2048), RATE)).toBeNull()
    expect(detectPitch(tone(220).map((s) => s * 0.01), RATE)).toBeNull()
  })

  it('finds no pitch in noise', () => {
    let seed = 7
    const noise = Float32Array.from({ length: 2048 }, () => {
      seed = (seed * 16807) % 2147483647
      return (seed / 2147483647 - 0.5) * 0.6
    })
    expect(detectPitch(noise, RATE)).toBeNull()
  })

  it('works on a halved 48 kHz buffer, as the microphone path does', () => {
    const full = tone(261.63, [1, 0.5], 4096, 48000)
    const reading = detectPitch(halve(full, new Float32Array(2048)), 24000)
    expect(reading!.hz).toBeCloseTo(261.63, 0)
  })
})
