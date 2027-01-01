import { describe, expect, it } from 'vitest'
import { fromDb, loudness, matchVolumes, MUSIC_DB, peakOf, safeMaster, toDb, VOICE_DB } from './loudness'

const RATE = 48000
const sine = (hz: number, gain: number, seconds: number, rate = RATE): Float32Array => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / rate))
const silence = (seconds: number, rate = RATE): Float32Array => new Float32Array(Math.round(seconds * rate))
const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

describe('loudness', () => {
  it('reads the reference tone as the standard says: a full-scale 997 Hz sine is -3.01 LUFS', () => {
    expect(loudness([sine(997, 1, 5)], RATE)).toBeCloseTo(-3.01, 1)
  })
  it('gives the same answer at another sample rate', () => {
    expect(loudness([sine(997, 1, 5, 44100)], 44100)).toBeCloseTo(-3.01, 1)
  })
  it('falls by as many dB as the sound is turned down', () => {
    expect(loudness([sine(997, fromDb(-20), 5)], RATE)).toBeCloseTo(-23.01, 1)
  })
  it('counts two channels as twice the sound', () => {
    const tone = sine(997, 0.5, 5)
    expect(loudness([tone, tone], RATE)! - loudness([tone], RATE)!).toBeCloseTo(3.01, 1)
  })
  it('hears bass as quieter than the same amount of midrange', () => {
    expect(loudness([sine(60, 0.5, 5)], RATE)!).toBeLessThan(loudness([sine(1000, 0.5, 5)], RATE)! - 3)
  })
  it('does not let silence between verses make a voice seem quiet', () => {
    const sung = sine(440, 0.3, 4)
    const withGaps = join(silence(10), sung, silence(20), sung, silence(10))
    expect(loudness([withGaps], RATE)).toBeCloseTo(loudness([sung], RATE)!, 0)
  })
  it('measures only the part asked for', () => {
    const both = join(sine(440, 0.05, 5), sine(440, 0.5, 5))
    expect(loudness([both], RATE, 5, 10)).toBeCloseTo(loudness([sine(440, 0.5, 5)], RATE)!, 1)
  })
  it('has nothing to say about silence, or about too little sound', () => {
    expect(loudness([silence(5)], RATE)).toBeNull()
    expect(loudness([sine(440, 0.5, 0.2)], RATE)).toBeNull()
    expect(loudness([], RATE)).toBeNull()
  })
})

describe('matchVolumes', () => {
  it('leaves the music alone and brings the voice to the original singer’s loudness', () => {
    expect(matchVolumes({ cover: -30, originalVocals: -18, music: -14 })).toEqual({ voiceDb: 12, musicDb: 0, from: 'song' })
    expect(matchVolumes({ cover: -10, originalVocals: -18, music: -14 })).toEqual({ voiceDb: -8, musicDb: 0, from: 'song' })
  })
  it('keeps the voice as far from the music as it was in the original', () => {
    const original = { originalVocals: -17.3, music: -12.1 }
    const { voiceDb, musicDb } = matchVolumes({ cover: -26.4, ...original })
    const balance = -26.4 + voiceDb - (original.music + musicDb)
    expect(balance).toBeCloseTo(original.originalVocals - original.music, 0)
  })
  it('turns the music down when a quiet recording needs more than the voice slider has', () => {
    const { voiceDb, musicDb } = matchVolumes({ cover: -60, originalVocals: -18, music: -14 })
    expect(voiceDb).toBe(VOICE_DB.max)
    expect(musicDb).toBe(VOICE_DB.max - 42)
    expect(musicDb).toBeGreaterThanOrEqual(MUSIC_DB.min)
  })
  it('uses a usual balance for a song with no vocal of its own', () => {
    expect(matchVolumes({ cover: -25, originalVocals: null, music: -14 })).toEqual({ voiceDb: 8, musicDb: 0, from: 'usual' })
  })
  it('changes nothing when there is nothing to measure', () => {
    expect(matchVolumes({ cover: null, originalVocals: -18, music: -14 })).toEqual({ voiceDb: 0, musicDb: 0, from: 'usual' })
    expect(matchVolumes({ cover: -25, originalVocals: null, music: null })).toEqual({ voiceDb: 0, musicDb: 0, from: 'usual' })
  })
})

describe('peaks and the master volume', () => {
  it('finds the loudest sample', () => {
    expect(peakOf([Float32Array.of(0.1, -0.7, 0.3), Float32Array.of(0.2)])).toBeCloseTo(0.7)
  })
  it('leaves a mix alone when it has room', () => {
    expect(safeMaster([{ peak: 0.5, gain: 1 }, { peak: 0.2, gain: 2 }])).toBe(1)
  })
  it('turns a mix down just enough not to clip', () => {
    const parts = [{ peak: 1, gain: 1 }, { peak: 0.5, gain: 2 }]
    expect(safeMaster(parts) * 2).toBeCloseTo(0.98)
  })
  it('converts between volumes and dB', () => {
    expect(toDb(fromDb(-6))).toBeCloseTo(-6)
    expect(fromDb(0)).toBe(1)
    expect(toDb(0)).toBe(-Infinity)
  })
})
