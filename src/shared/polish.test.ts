import { describe, expect, it } from 'vitest'
import { biquad, cleanPolish, compress, deEss, DEFAULT_POLISH, denoise, fft, finishLevels, POLISH_CEILING, POLISH_LOUDNESS, POLISH_PRESET_NAMES, POLISH_PRESETS, polishDry, presetOf, runBiquad, shapeTone, singingLevelDb, spaceFor, type NoiseReport } from './polish'
import { loudness } from './loudness'

const RATE = 48000
const rms = (samples: Float32Array, from = 0, to = samples.length) => {
  let sum = 0
  for (let i = from; i < to; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / Math.max(1, to - from))
}
const db = (ratio: number) => 20 * Math.log10(ratio)
/** The same numbers every run. */
const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
const sine = (hz: number, seconds: number, level = 0.5) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE))
const noiseOf = (seconds: number, level: number, seed = 7) => {
  const next = random(seed)
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => level * next())
}
/** A "sung" phrase: a note with overtones, on for a second and off for half, over and over. */
const phrases = (seconds: number) => {
  const out = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    const within = t % 1.5
    if (within > 1) continue
    const swell = Math.min(1, within / 0.05, (1 - within) / 0.05)
    out[i] = swell * (0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.15 * Math.sin(2 * Math.PI * 440 * t) + 0.08 * Math.sin(2 * Math.PI * 880 * t) + 0.04 * Math.sin(2 * Math.PI * 2640 * t))
  }
  return out
}
const add = (a: Float32Array, b: Float32Array) => a.map((value, i) => value + b[i])
const sung = (t: number) => t % 1.5 <= 1

describe('fft', () => {
  it('finds a tone at its frequency', () => {
    const re = Float64Array.from({ length: 1024 }, (_, i) => Math.cos((2 * Math.PI * 32 * i) / 1024))
    const im = new Float64Array(1024)
    fft(re, im)
    const size = Array.from(re, (value, k) => Math.hypot(value, im[k]))
    expect(size[32]).toBeCloseTo(512, 6)
    expect(size[33]).toBeCloseTo(0, 6)
    expect(size.indexOf(Math.max(...size.slice(0, 512)))).toBe(32)
  })
  it('gives the sound back when run both ways', () => {
    const next = random(3)
    const original = Float64Array.from({ length: 2048 }, () => next())
    const re = original.slice()
    const im = new Float64Array(2048)
    fft(re, im)
    fft(re, im, true)
    for (let i = 0; i < 2048; i += 97) expect(re[i]).toBeCloseTo(original[i], 10)
  })
  it('refuses a size that is not a power of two', () => {
    expect(() => fft(new Float64Array(1000), new Float64Array(1000))).toThrow()
  })
})

describe('denoise', () => {
  const clean = phrases(9)
  const hiss = noiseOf(9, 0.02)
  const noisy = add(clean, hiss)
  /** The level in the gaps between phrases, and the error against the clean voice while singing. */
  const measure = (out: Float32Array) => {
    let gap = 0, gaps = 0, wrong = 0, voiced = 0, voice = 0
    for (let i = RATE; i < out.length - RATE; i++) {
      const t = i / RATE
      if (t % 1.5 > 1.1 && t % 1.5 < 1.4) { gap += out[i] * out[i]; gaps++ }
      if (t % 1.5 > 0.1 && t % 1.5 < 0.9) { wrong += (out[i] - clean[i]) ** 2; voice += clean[i] ** 2; voiced++ }
    }
    return { gapDb: db(Math.sqrt(gap / gaps)), errorDb: db(Math.sqrt(wrong / voiced) / Math.sqrt(voice / voiced)) }
  }

  it('leaves the sound alone at nothing', () => {
    expect(Array.from(denoise(noisy, RATE, 0).subarray(5000, 5010))).toEqual(Array.from(noisy.subarray(5000, 5010)))
  })

  it('gives back the same sound when there is nothing to take out', () => {
    // The overlapping stretches must add up to exactly what went in.
    const report: NoiseReport = { floorDb: null, frames: 0, quietFrames: 0 }
    const quietRoom = add(clean, noiseOf(9, 0.00001))
    const out = denoise(quietRoom, RATE, 0.5, report)
    let worst = 0
    for (let i = 0; i < out.length; i++) if (sung(i / RATE)) worst = Math.max(worst, Math.abs(out[i] - quietRoom[i]))
    expect(worst).toBeLessThan(0.002)
  })

  it('pushes the background down between phrases, further at full strength', () => {
    const before = measure(noisy).gapDb
    const half = measure(denoise(noisy, RATE, 0.5)).gapDb
    const full = measure(denoise(noisy, RATE, 1)).gapDb
    expect(before - half).toBeGreaterThan(12)
    expect(before - full).toBeGreaterThan(22)
  })

  it('keeps the voice: what is sung comes out closer to the clean voice than it went in', () => {
    const before = measure(noisy).errorDb
    const after = measure(denoise(noisy, RATE, 0.6)).errorDb
    expect(after).toBeLessThan(before - 3)
    // The voice is not thinned: its level while singing hardly moves.
    const out = denoise(noisy, RATE, 0.6)
    expect(Math.abs(db(rms(out, 2 * RATE * 0.75, 2 * RATE * 0.75 + 20000) / rms(clean, 2 * RATE * 0.75, 2 * RATE * 0.75 + 20000)))).toBeLessThan(1)
  })

  it('is the same length, with no stray values', () => {
    const out = denoise(noisy, RATE, 1)
    expect(out).toHaveLength(noisy.length)
    expect(out.every(Number.isFinite)).toBe(true)
  })

  it('reports how far below the singing the background is', () => {
    const report: NoiseReport = { floorDb: null, frames: 0, quietFrames: 0 }
    denoise(noisy, RATE, 0.5, report)
    expect(report.floorDb).toBeLessThan(-20)
    expect(report.quietFrames).toBeGreaterThan(8)
  })

  it('does nothing to singing with no gaps in it, rather than guess', () => {
    const steady = add(sine(220, 6, 0.3), noiseOf(6, 0.02))
    const out = denoise(steady, RATE, 1)
    expect(Math.abs(db(rms(out) / rms(steady)))).toBeLessThan(0.5)
  })

  it('does not take a pause in the recording (exact silence) for the room', () => {
    const paused = noisy.slice()
    paused.fill(0, 3 * RATE, 4.5 * RATE)
    const report: NoiseReport = { floorDb: null, frames: 0, quietFrames: 0 }
    denoise(paused, RATE, 0.5, report)
    expect(report.floorDb).toBeGreaterThan(-60)
  })

  it('does not mistake quiet singing for the room when the gaps are exact silence', () => {
    // A very clean microphone: nothing at all between phrases, and phrases that fade in and out.
    const out = denoise(clean, RATE, 1)
    let worst = 0
    for (let i = 0; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - clean[i]))
    expect(worst).toBeLessThan(0.01)
  })

  it('leaves a recording too short to judge as it is', () => {
    const short = noiseOf(0.2, 0.1)
    expect(Array.from(denoise(short, RATE, 1))).toEqual(Array.from(short))
  })
})

describe('filters', () => {
  const through = (hz: number, run: (samples: Float32Array) => Float32Array) => {
    const out = run(sine(hz, 1))
    return db(rms(out, RATE / 2) / rms(sine(hz, 1), RATE / 2))
  }
  it('cut rumble and pass the voice', () => {
    const highpass = biquad('highpass', 80, RATE)
    expect(through(30, (samples) => runBiquad(samples, highpass))).toBeLessThan(-14)
    expect(through(400, (samples) => runBiquad(samples, highpass))).toBeGreaterThan(-0.5)
  })
  it('lift and lower by the amount asked', () => {
    expect(through(12000, (samples) => runBiquad(samples, biquad('highshelf', 6000, RATE, 6)))).toBeCloseTo(6, 0)
    expect(through(60, (samples) => runBiquad(samples, biquad('lowshelf', 300, RATE, -4)))).toBeCloseTo(-4, 0)
    expect(through(3200, (samples) => runBiquad(samples, biquad('peaking', 3200, RATE, 3, 0.9)))).toBeCloseTo(3, 1)
  })
  it('shape the tone brighter or darker', () => {
    expect(through(15000, (samples) => shapeTone(samples, RATE, 1))).toBeGreaterThan(3)
    expect(through(15000, (samples) => shapeTone(samples, RATE, -1))).toBeLessThan(-3)
    expect(Math.abs(through(1000, (samples) => shapeTone(samples, RATE, 0)))).toBeLessThan(0.2)
  })
})

describe('deEss', () => {
  // A vowel for a second, then an "s" (hiss above 5 kHz) for a quarter, with the vowel carrying on quietly under it.
  const vowel = sine(300, 1.5, 0.3)
  const hiss = runBiquad(noiseOf(1.5, 0.5, 11), biquad('highpass', 6000, RATE))
  const word = vowel.map((value, i) => (i > RATE ? value * 0.2 + (i < RATE * 1.25 ? hiss[i] : 0) : value))
  it('turns the "s" down and leaves the vowel alone', () => {
    const out = deEss(word.slice(), RATE, 1)
    const s = db(rms(out, RATE * 1.05, RATE * 1.2) / rms(word, RATE * 1.05, RATE * 1.2))
    expect(s).toBeLessThan(-4)
    expect(s).toBeGreaterThan(-13)
    expect(Math.abs(db(rms(out, RATE * 0.2, RATE * 0.9) / rms(word, RATE * 0.2, RATE * 0.9)))).toBeLessThan(0.1)
  })
  it('does less at a lower setting, and nothing at none', () => {
    const half = deEss(word.slice(), RATE, 0.5)
    const full = deEss(word.slice(), RATE, 1)
    expect(rms(half, RATE * 1.05, RATE * 1.2)).toBeGreaterThan(rms(full, RATE * 1.05, RATE * 1.2))
    expect(Array.from(deEss(word.slice(), RATE, 0).subarray(RATE * 1.1, RATE * 1.1 + 5))).toEqual(Array.from(word.subarray(RATE * 1.1, RATE * 1.1 + 5)))
  })
})

describe('compress', () => {
  // A quiet line, then a loud one.
  const quiet = sine(220, 2, 0.05)
  const loudLine = sine(220, 2, 0.6)
  const song = Float32Array.from([...quiet, ...loudLine])
  const spread = (samples: Float32Array) => db(rms(samples, 3 * RATE, 4 * RATE) / rms(samples, RATE, 2 * RATE))
  it('brings loud and quiet closer together, more at a higher setting', () => {
    const before = spread(song)
    const some = spread(compress(song.slice(), RATE, 0.5))
    const lots = spread(compress(song.slice(), RATE, 1))
    expect(some).toBeLessThan(before - 3)
    expect(lots).toBeLessThan(some - 1)
  })
  it('does nothing at none, or to silence', () => {
    expect(Array.from(compress(song.slice(), RATE, 0).subarray(1000, 1005))).toEqual(Array.from(song.subarray(1000, 1005)))
    expect(compress(new Float32Array(1000), RATE, 1).every((sample) => sample === 0)).toBe(true)
  })
  it('treats a quiet microphone like a loud one', () => {
    const faint = song.map((value) => value * 0.05)
    expect(spread(compress(faint, RATE, 0.7))).toBeCloseTo(spread(compress(song.slice(), RATE, 0.7)), 1)
  })
  it('measures the singing, not the silence around it', () => {
    const padded = Float32Array.from([...new Float32Array(RATE * 4), ...sine(220, 2, 0.5)])
    expect(singingLevelDb(padded, RATE)).toBeCloseTo(db(0.5 / Math.SQRT2), 0)
  })
})

describe('finishLevels', () => {
  it('brings a quiet voice and a loud one to the same loudness', () => {
    for (const level of [0.02, 0.4]) {
      const voice = [phrases(8).map((value) => value * (level / 0.3))]
      finishLevels(voice, RATE, true)
      expect(loudness(voice, RATE)!).toBeCloseTo(POLISH_LOUDNESS, 0)
    }
  })
  it('never lets a sample past the ceiling', () => {
    const hot = [sine(220, 1, 3), sine(330, 1, 3)]
    finishLevels(hot, RATE, false)
    for (const channel of hot) expect(Math.max(...channel.map(Math.abs))).toBeLessThanOrEqual(POLISH_CEILING + 1e-6)
  })
  it('leaves the level alone when not asked to set it', () => {
    const voice = [sine(220, 1, 0.3)]
    expect(finishLevels(voice, RATE, false)).toBe(1)
    expect(voice[0][1234]).toBeCloseTo(sine(220, 1, 0.3)[1234], 6)
  })
})

describe('settings', () => {
  it('come out in range whatever went in', () => {
    expect(cleanPolish(null)).toEqual(DEFAULT_POLISH)
    expect(cleanPolish({ denoise: 9, deEss: -1, tone: -7, compress: 'lots', space: 'cave', reverb: Number.NaN, echo: 0.333333, normalise: false })).toEqual({ ...DEFAULT_POLISH, denoise: 1, deEss: 0, tone: -1, echo: 0.33, normalise: false })
  })
  it('know which preset they are', () => {
    for (const name of POLISH_PRESET_NAMES) expect(presetOf(cleanPolish(POLISH_PRESETS[name]))).toBe(name)
    expect(presetOf({ ...POLISH_PRESETS.studio, reverb: 0.31 })).toBeNull()
  })
  it('ask for a room only when there is some of it', () => {
    expect(spaceFor({ ...DEFAULT_POLISH, space: 'none', echo: 0 })).toEqual({ reverb: null, echo: null })
    expect(spaceFor({ ...DEFAULT_POLISH, space: 'hall', reverb: 0 }).reverb).toBeNull()
    expect(spaceFor({ ...DEFAULT_POLISH, space: 'hall', reverb: 0.5, echo: 0.5 })).toMatchObject({ reverb: { level: 0.45 }, echo: { level: 0.3 } })
  })
})

describe('polishDry', () => {
  const take = add(phrases(6), noiseOf(6, 0.01))
  it('keeps the recording’s length and timing', () => {
    const { samples } = polishDry(take, RATE, DEFAULT_POLISH)
    expect(samples).toHaveLength(take.length)
    // The start of the second phrase (1.5 s in) is still where it was: the first loud sample is within a millisecond.
    const onset = (x: Float32Array) => { for (let i = Math.round(1.3 * RATE); i < x.length; i++) if (Math.abs(x[i]) > 0.02) return i; return -1 }
    expect(Math.abs(onset(samples) - onset(phrases(6)))).toBeLessThan(RATE * 0.004)
  })
  it('does not touch what it was given, and reuses the noise-removed sound', () => {
    const before = take.slice()
    const first = polishDry(take, RATE, DEFAULT_POLISH)
    expect(Array.from(take.subarray(0, 50))).toEqual(Array.from(before.subarray(0, 50)))
    const second = polishDry(take, RATE, { ...DEFAULT_POLISH, tone: -0.5 }, first.cleaned)
    expect(second.cleaned).toBe(first.cleaned)
    expect(polishDry(take, RATE, { ...DEFAULT_POLISH, denoise: 0.9 }, first.cleaned).cleaned).not.toBe(first.cleaned)
  })
})
