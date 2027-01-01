import { describe, expect, it } from 'vitest'
import { lagBetween, LagReadings, loudness } from './captureLag'

const RATE = 48_000

/** Something like music: noise whose loudness comes and goes in uneven beats. */
function music(seconds: number, seed = 7): Float32Array {
  let state = seed
  const random = (): number => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
  const out = new Float32Array(Math.round(seconds * RATE))
  let level = 0.2
  let until = 0
  for (let index = 0; index < out.length; index++) {
    if (index >= until) {
      level = 0.05 + random() * 0.6
      until = index + Math.round((0.02 + random() * 0.12) * RATE)
    }
    out[index] = (random() * 2 - 1) * level
  }
  return out
}

/** The same sound, `ms` late, and quieter, as a pick-up would give it back. */
function late(sound: Float32Array, ms: number, gain = 0.5): Float32Array {
  const shift = Math.round((ms * RATE) / 1000)
  const out = new Float32Array(sound.length)
  for (let index = shift; index < out.length; index++) out[index] = sound[index - shift] * gain
  return out
}

describe('how late a copy of a sound is', () => {
  it('follows loudness step by step', () => {
    expect([...loudness(Float32Array.from([1, -1, 0.5, -0.5, 0, 0, 9]), 2)]).toEqual([1, 0.5, 0])
  })

  it.each([0, 12, 47, 110, 240])('finds a copy that is %i ms late', (ms) => {
    const sound = music(0.68)
    expect(lagBetween(sound, late(sound, ms), RATE)).toBe(ms)
  })

  it('is not put off by other sound mixed into the copy', () => {
    const sound = music(0.68)
    const other = music(0.68, 99)
    const copy = late(sound, 60).map((sample, index) => sample + other[index] * 0.1)
    expect(lagBetween(sound, copy, RATE)).toBe(60)
  })

  it('says nothing of silence, or of two sounds that are not the same', () => {
    const sound = music(0.68)
    expect(lagBetween(sound, new Float32Array(sound.length), RATE)).toBeNull()
    expect(lagBetween(new Float32Array(sound.length), sound, RATE)).toBeNull()
    expect(lagBetween(sound, music(0.68, 1234), RATE)).toBeNull()
    expect(lagBetween(sound, sound.slice(1), RATE)).toBeNull()
  })

  it('settles on the middle of the latest readings', () => {
    const readings = new LagReadings(5)
    readings.add(40)
    readings.add(null)
    readings.add(44)
    expect(readings.value).toBeNull()
    readings.add(41)
    expect(readings.value).toBe(41)
    for (const ms of [90, 42, 43, 43]) readings.add(ms)
    expect(readings.value).toBe(43)
  })
})
