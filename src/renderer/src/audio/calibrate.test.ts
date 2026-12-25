import { describe, expect, it } from 'vitest'
import { combine, findBeep } from './calibrate'

const RATE = 48000

/** Half a second of faint noise with an optional 2 kHz beep starting at `at` seconds. */
function recording(at: number | null, loudness = 0.3, frequency = 2000): Float32Array {
  let seed = 11
  const samples = Float32Array.from({ length: RATE / 2 }, () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 2147483647 - 0.5) * 0.01
  })
  if (at != null) {
    const start = Math.round(at * RATE)
    for (let i = 0; i < RATE * 0.06; i++) samples[start + i] += loudness * Math.sin((2 * Math.PI * frequency * i) / RATE)
  }
  return samples
}

describe('findBeep', () => {
  it.each([0.05, 0.2, 0.37])('finds a beep starting at %f s to within 4 ms', (at) => {
    const found = findBeep(recording(at), RATE)
    expect(found).not.toBeNull()
    expect(Math.abs(found! / RATE - at)).toBeLessThan(0.004)
  })

  it('finds a quiet beep, as heard from across a room', () => {
    expect(findBeep(recording(0.2, 0.02), RATE)).not.toBeNull()
  })

  it('hears nothing in room noise, silence, or a sound at another pitch', () => {
    expect(findBeep(recording(null), RATE)).toBeNull()
    expect(findBeep(new Float32Array(RATE / 2), RATE)).toBeNull()
    expect(findBeep(recording(0.2, 0.3, 500), RATE)).toBeNull()
  })
})

describe('combine', () => {
  it('takes the middle of consistent measurements', () => {
    expect(combine([0.21, 0.2, 0.22, 0.2, 0.205, 0.31])).toMatchObject({ roundTripMs: 210, heard: 6 })
  })

  it('refuses too few or inconsistent measurements', () => {
    expect(combine([0.2, 0.21])).toBeNull()
    expect(combine([0.05, 0.1, 0.2, 0.3, 0.4])).toBeNull()
  })
})
