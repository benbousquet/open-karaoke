import { describe, expect, it } from 'vitest'
import { hzToMidi } from '@shared/pitch'
import { detectPitch, halve } from './pitch'

const RATE = 24_000 // what the detector is given: half of a phone's usual 48,000
const tone = (hz: number, loudness = 0.5, length = 1024): Float32Array => Float32Array.from({ length }, (_, i) => loudness * Math.sin((2 * Math.PI * hz * i) / RATE))

describe('hearing the note a singer is on', () => {
  it('finds the pitch of a steady note across a singing range', () => {
    for (const hz of [110, 220, 261.63, 440, 660, 880]) {
      const heard = detectPitch(tone(hz), RATE)
      expect(heard).not.toBeNull()
      // Within a fifth of a semitone: far closer than scoring asks for.
      expect(Math.abs(hzToMidi(heard!) - hzToMidi(hz))).toBeLessThan(0.2)
    }
  })

  it('hears a note with overtones as its lowest part, not an octave up', () => {
    const voice = Float32Array.from({ length: 1024 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / RATE) + 0.25 * Math.sin((2 * Math.PI * 440 * i) / RATE) + 0.1 * Math.sin((2 * Math.PI * 660 * i) / RATE))
    expect(Math.abs(hzToMidi(detectPitch(voice, RATE)!) - hzToMidi(220))).toBeLessThan(0.2)
  })

  it('hears nothing in silence or near-silence', () => {
    expect(detectPitch(new Float32Array(1024), RATE)).toBeNull()
    expect(detectPitch(tone(220, 0.004), RATE)).toBeNull()
  })

  it('hears nothing in noise', () => {
    let seed = 7
    const noise = Float32Array.from({ length: 1024 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.8)
    expect(detectPitch(noise, RATE)).toBeNull()
  })
})

describe('halving the sample rate', () => {
  it('averages neighbours and reports the loudest sample', () => {
    const out = new Float32Array(3)
    const peak = halve(Float32Array.from([0.2, 0.4, -1, -0.5, 0, 0]), out)
    expect([...out].map((value) => Number(value.toFixed(3)))).toEqual([0.3, -0.75, 0])
    expect(peak).toBeCloseTo(0.75)
  })
})
