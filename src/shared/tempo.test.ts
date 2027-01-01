import { describe, expect, it } from 'vitest'
import { isTempoPercent, songTimeAt, stepTempo, toSlowed, toSong, voiceCue } from './tempo'

describe('slowed playback', () => {
  it('converts between the song and its stretched copy', () => {
    expect(toSlowed(30, 0.75)).toBe(40)
    expect(toSong(40, 0.75)).toBe(30)
    expect(toSong(toSlowed(12.34, 0.6), 0.6)).toBeCloseTo(12.34)
    expect(toSlowed(30, 1)).toBe(30)
  })

  it('reads the place in the song off the audio clock', () => {
    // Started from 20 s when the clock read 100; four seconds on, at half speed, the song has moved two.
    expect(songTimeAt({ when: 100, offset: 20 }, 104, 0.5)).toBe(22)
    expect(songTimeAt({ when: 100, offset: 20 }, 104, 1)).toBe(24)
    // Just before the music starts, the song is just before where it starts from.
    expect(songTimeAt({ when: 100, offset: 20 }, 99.95, 1)).toBeCloseTo(19.95)
  })

  it('steps through the speeds on offer', () => {
    expect(stepTempo(100, -1)).toBe(85)
    expect(stepTempo(85, -1)).toBe(75)
    expect(stepTempo(50, -1)).toBe(50)
    expect(stepTempo(100, 1)).toBe(100)
    expect(stepTempo(60, 1)).toBe(75)
    expect(stepTempo(72, 1)).toBe(85) // from the nearest one on offer
    expect(isTempoPercent(75)).toBe(true)
    expect(isTempoPercent(70)).toBe(false)
  })

  it('cues a recorded voice against the music', () => {
    // The voice begins 2 s before where the music starts from, and is 0.1 s late: skip 2.1 s of it.
    const ahead = voiceCue(38, 0.1, 40)
    expect(ahead.skip).toBeCloseTo(2.1)
    expect(ahead.wait).toBe(0)
    // The voice begins 3 s after where the music starts from: wait, less the lateness.
    const behind = voiceCue(43, 0.1, 40)
    expect(behind.skip).toBe(0)
    expect(behind.wait).toBeCloseTo(2.9)
  })
})
