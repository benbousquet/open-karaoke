/**
 * Polishing a cover: taking the plain recording of a singer's voice and
 * making it sound more finished. Background noise is taken out, harsh "s"
 * sounds are softened, the tone is shaped, loud and quiet passages are
 * brought closer together, and the level is set.
 *
 * Everything here is arithmetic on samples, with no audio engine: it gives
 * the same result every time, can be measured in a test, and runs off the
 * window's main thread. The reverb and echo are added afterwards by the audio
 * engine (see src/renderer/src/audio/polisher.ts) from the rooms in voiceFx.ts.
 *
 * Nothing here adds delay: the polished voice has the same length and the
 * same timing as the recording it was made from, so it still lines up with
 * the music.
 */

import { fromDb, loudness, toDb } from './loudness'
import { HALL, PLATE, ROOM, SLAP, type EchoShape, type ReverbShape } from './voiceFx'

// ---------------------------------------------------------------- settings

export const POLISH_SPACES = ['none', 'room', 'plate', 'hall'] as const
export type PolishSpace = (typeof POLISH_SPACES)[number]

/** How a cover is polished. Amounts run from 0 (not at all) to 1. */
export interface PolishSettings {
  /** How hard background noise is pushed down. */
  denoise: number
  /** How much harsh "s" and "sh" sounds are softened. */
  deEss: number
  /** Darker and warmer (-1) to brighter and clearer (+1). */
  tone: number
  /** How much loud and quiet passages are brought together. */
  compress: number
  /** The room the reverb is, and how much of it. */
  space: PolishSpace
  reverb: number
  /** How much repeating echo. */
  echo: number
  /** Bring the finished voice to a usual loudness. */
  normalise: boolean
}

export const POLISH_PRESETS = {
  clean: { denoise: 0.5, deEss: 0.3, tone: 0, compress: 0.3, space: 'room', reverb: 0.1, echo: 0, normalise: true },
  studio: { denoise: 0.6, deEss: 0.5, tone: 0.3, compress: 0.55, space: 'plate', reverb: 0.3, echo: 0, normalise: true },
  hall: { denoise: 0.5, deEss: 0.4, tone: -0.1, compress: 0.4, space: 'hall', reverb: 0.5, echo: 0.1, normalise: true },
  bright: { denoise: 0.6, deEss: 0.6, tone: 0.6, compress: 0.75, space: 'plate', reverb: 0.25, echo: 0.2, normalise: true },
  karaoke: { denoise: 0.4, deEss: 0.3, tone: 0.1, compress: 0.5, space: 'plate', reverb: 0.4, echo: 0.55, normalise: true },
} as const satisfies Record<string, PolishSettings>
export type PolishPreset = keyof typeof POLISH_PRESETS
export const POLISH_PRESET_NAMES = Object.keys(POLISH_PRESETS) as PolishPreset[]
export const DEFAULT_POLISH: PolishSettings = POLISH_PRESETS.studio

const amount = (value: unknown, low: number, high: number, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(high, Math.max(low, value)) * 100) / 100 : fallback)

/** Settings that arrived from somewhere else (a saved file, the window), put in order. */
export function cleanPolish(raw: unknown): PolishSettings {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof PolishSettings, unknown>>
  return {
    denoise: amount(given.denoise, 0, 1, DEFAULT_POLISH.denoise),
    deEss: amount(given.deEss, 0, 1, DEFAULT_POLISH.deEss),
    tone: amount(given.tone, -1, 1, DEFAULT_POLISH.tone),
    compress: amount(given.compress, 0, 1, DEFAULT_POLISH.compress),
    space: POLISH_SPACES.includes(given.space as PolishSpace) ? (given.space as PolishSpace) : DEFAULT_POLISH.space,
    reverb: amount(given.reverb, 0, 1, DEFAULT_POLISH.reverb),
    echo: amount(given.echo, 0, 1, DEFAULT_POLISH.echo),
    normalise: given.normalise !== false,
  }
}

/** The preset these settings are, if they are exactly one. */
export function presetOf(settings: PolishSettings): PolishPreset | null {
  return POLISH_PRESET_NAMES.find((name) => (Object.keys(settings) as (keyof PolishSettings)[]).every((key) => POLISH_PRESETS[name][key] === settings[key])) ?? null
}

/** The reverb and echo these settings ask for, with their levels; null for a part that is not wanted. */
export function spaceFor(settings: PolishSettings): { reverb: { shape: ReverbShape; level: number } | null; echo: { shape: EchoShape; level: number } | null } {
  const shape = settings.space === 'room' ? ROOM : settings.space === 'plate' ? PLATE : settings.space === 'hall' ? HALL : null
  return {
    reverb: shape && settings.reverb > 0 ? { shape, level: settings.reverb * 0.9 } : null,
    echo: settings.echo > 0 ? { shape: SLAP, level: settings.echo * 0.6 } : null,
  }
}

// ---------------------------------------------------------------- the Fourier transform

interface FftPlan {
  size: number
  cos: Float64Array
  sin: Float64Array
  swap: Uint32Array
}
const plans = new Map<number, FftPlan>()
function planFor(size: number): FftPlan {
  let plan = plans.get(size)
  if (plan) return plan
  if (size < 2 || (size & (size - 1)) !== 0) throw new Error('The transform needs a power-of-two size.')
  const cos = new Float64Array(size / 2)
  const sin = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size)
    sin[i] = Math.sin((2 * Math.PI * i) / size)
  }
  const swap = new Uint32Array(size)
  const bits = Math.log2(size)
  for (let i = 0; i < size; i++) {
    let reversed = 0
    for (let bit = 0; bit < bits; bit++) reversed |= ((i >> bit) & 1) << (bits - 1 - bit)
    swap[i] = reversed
  }
  plan = { size, cos, sin, swap }
  plans.set(size, plan)
  return plan
}

/**
 * The fast Fourier transform, in place: sound as samples in, sound as
 * frequencies out (or the other way with `inverse`). `re` and `im` are the
 * two halves of each number; their length must be a power of two.
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const size = re.length
  const { cos, sin, swap } = planFor(size)
  for (let i = 0; i < size; i++) {
    const j = swap[i]
    if (j > i) {
      const r = re[i]
      re[i] = re[j]
      re[j] = r
      const m = im[i]
      im[i] = im[j]
      im[j] = m
    }
  }
  for (let half = 1; half < size; half <<= 1) {
    const step = size / (half << 1)
    for (let start = 0; start < size; start += half << 1) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]
        const wi = inverse ? sin[k * step] : -sin[k * step]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < size; i++) {
      re[i] /= size
      im[i] /= size
    }
  }
}

// ---------------------------------------------------------------- background noise

/** What the noise remover found, for anyone who wants to show or test it. */
export interface NoiseReport {
  /** How loud the background is against the singing, in dB (negative: quieter). Null when no background could be told apart. */
  floorDb: number | null
  /** How many stretches of sound were looked at, and how many of them were taken to be background only. */
  frames: number
  quietFrames: number
}

/** The quietest share of the recording is taken to be background with nobody singing. */
const QUIET_SHARE = 0.1
/** How many stretches, spread over the recording, are looked at to find what each frequency holds when it is emptiest. */
const NOISE_SAMPLE = 300
const EMPTIEST_SHARE = 0.2
/** Noise at its emptiest fifth is about half its average: this allows for that, and a little more. */
const EMPTIEST_ALLOWANCE = 2.5
/** Fewer quiet stretches than this and the background cannot be judged: the sound is left alone. */
const MIN_QUIET_FRAMES = 8

/**
 * Take steady background noise (hiss, hum, a fan, the room) out of a voice.
 *
 * The method is spectral gating. The recording is cut into short overlapping
 * stretches and each is split into its frequencies. The quietest tenth of the
 * stretches (the gaps between lines, where nobody sings) show what the
 * background alone sounds like, frequency by frequency. Then in every stretch
 * each frequency is compared with that background: well above it, it is kept;
 * near or below it, it is turned down. The changes are smoothed from one
 * stretch to the next and across neighbouring frequencies, which is what
 * keeps the result from warbling.
 *
 * It removes noise that stays the same. It does not remove sounds that come
 * and go (a door, talking, the music leaking from the speakers): those are
 * not "background" to this method, and are left as they were.
 *
 * `strength` runs from 0 (nothing) to 1 (the background pushed down by about 30 dB).
 */
export function denoise(samples: Float32Array, sampleRate: number, strength: number, report?: NoiseReport): Float32Array {
  const size = sampleRate >= 32000 ? 2048 : 1024
  const hop = size / 4
  const bins = size / 2 + 1
  // Silence is put before and after, so that every sample of the recording sits under four overlapping stretches.
  const lead = size - hop
  const padded = new Float32Array(lead + samples.length + size)
  padded.set(samples, lead)
  const frames = Math.floor((padded.length - size) / hop) + 1
  // The stretches that lie wholly inside the recording: only these say anything about its background.
  const firstInside = Math.ceil(lead / hop)
  const lastInside = Math.floor((lead + samples.length - size) / hop)
  const inside = Math.max(0, lastInside - firstInside + 1)
  if (report) Object.assign(report, { floorDb: null, frames: inside, quietFrames: 0 })
  if (!(strength > 0) || inside < MIN_QUIET_FRAMES * 2) return samples.slice()

  // A window whose square adds up evenly when stretches overlap by three quarters.
  const window = new Float64Array(size)
  for (let i = 0; i < size; i++) window[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  const analyse = (frame: number) => {
    const at = frame * hop
    for (let i = 0; i < size; i++) {
      re[i] = padded[at + i] * window[i]
      im[i] = 0
    }
    fft(re, im)
  }

  // First pass: how loud each stretch is, to find the quiet ones.
  const power = new Float64Array(frames)
  const heard: number[] = []
  for (let frame = firstInside; frame <= lastInside; frame++) {
    const at = frame * hop
    let sum = 0
    let zeros = 0
    let longestZeros = 0
    for (let i = 0; i < size; i++) {
      const sample = padded[at + i]
      sum += sample * sample
      zeros = sample === 0 ? zeros + 1 : 0
      if (zeros > longestZeros) longestZeros = zeros
    }
    power[frame] = sum
    // Exact silence is a gap in the recording (a pause, or a microphone that gates itself), not the room:
    // a stretch with any run of it says nothing about the background.
    if (sum > 1e-10 && longestZeros < 32) heard.push(frame)
  }
  if (heard.length < MIN_QUIET_FRAMES * 2) return samples.slice()
  const heardInOrder = heard.slice()
  heard.sort((a, b) => power[a] - power[b])
  const quiet = heard.slice(0, Math.max(MIN_QUIET_FRAMES, Math.floor(heard.length * QUIET_SHARE)))

  // The background's spectrum: the average of the quiet stretches, frequency by frequency.
  const noise = new Float64Array(bins)
  for (const frame of quiet) {
    analyse(frame)
    for (let k = 0; k < bins; k++) noise[k] += Math.hypot(re[k], im[k])
  }
  for (let k = 0; k < bins; k++) noise[k] /= quiet.length

  // A check on that, in case the quiet stretches were quiet singing and not the room (a recording with no
  // gaps, or one so clean that its gaps are exact silence). Background is there all the time; a voice is
  // only ever in a few frequencies at once. So what a frequency holds in its emptiest fifth of the
  // recording is an upper limit on its background, whatever the quiet stretches said.
  const sampled = Array.from({ length: Math.min(NOISE_SAMPLE, heard.length) }, (_, n) => heardInOrder[Math.floor((n * heardInOrder.length) / Math.min(NOISE_SAMPLE, heard.length))])
  const seen = sampled.map(() => new Float32Array(bins))
  sampled.forEach((frame, n) => {
    analyse(frame)
    for (let k = 0; k < bins; k++) seen[n][k] = Math.hypot(re[k], im[k])
  })
  const column = new Float32Array(sampled.length)
  for (let k = 0; k < bins; k++) {
    for (let n = 0; n < sampled.length; n++) column[n] = seen[n][k]
    column.sort()
    noise[k] = Math.min(noise[k], EMPTIEST_ALLOWANCE * column[Math.floor(sampled.length * EMPTIEST_SHARE)])
  }

  // If the "quiet" stretches are nearly as loud as the singing, there were no gaps to learn from: go gently, or not at all.
  const loud = power[heard[Math.floor(heard.length * 0.9)]]
  const quietPower = quiet.reduce((sum, frame) => sum + power[frame], 0) / quiet.length
  const floorDb = 10 * Math.log10(quietPower / Math.max(loud, 1e-20))
  if (report) Object.assign(report, { floorDb, quietFrames: quiet.length })
  const trust = Math.min(1, Math.max(0, (-floorDb - 6) / 8))
  const much = strength * trust
  if (!(much > 0)) return samples.slice()

  // How far above the background a frequency must be to count as voice, and how far the rest is turned down.
  const over = 1.5 + 1.5 * much
  const floor = fromDb(-(6 + 24 * much))
  // After a sound, its frequencies are let go slowly (about 60 ms), so word endings are not clipped.
  const release = Math.exp(-hop / (sampleRate * 0.06))

  const out = new Float64Array(padded.length)
  const held = new Float64Array(bins)
  const smooth = new Float64Array(bins)
  const size2 = new Float64Array(bins)
  const steady = new Float64Array(bins)
  for (let frame = 0; frame < frames; frame++) {
    analyse(frame)
    for (let k = 0; k < bins; k++) size2[k] = re[k] * re[k] + im[k] * im[k]
    for (let k = 0; k < bins; k++) {
      // Noise jumps about from one stretch and one frequency to the next; a voice does not. Judged on the
      // average of each frequency with its neighbours and with the stretch before, a stray jump of the
      // noise no longer passes for a voice (the chirping that a careless noise remover leaves behind).
      const around = (size2[Math.max(k - 1, 0)] + size2[k] + size2[Math.min(k + 1, bins - 1)]) / 3
      steady[k] = frame === 0 ? around : 0.5 * steady[k] + 0.5 * around
      const background = over * noise[k]
      const ratio = steady[k] / Math.max(background * background, 1e-30)
      const wanted = ratio > 1 ? Math.max(floor, 1 - 1 / ratio) : floor
      held[k] = Math.max(wanted, held[k] * release)
    }
    for (let k = 0; k < bins; k++) smooth[k] = (held[Math.max(k - 1, 0)] + held[k] + held[Math.min(k + 1, bins - 1)]) / 3
    for (let k = 0; k < bins; k++) {
      re[k] *= smooth[k]
      im[k] *= smooth[k]
      if (k > 0 && k < bins - 1) {
        re[size - k] *= smooth[k]
        im[size - k] *= smooth[k]
      }
    }
    fft(re, im, true)
    const at = frame * hop
    // The windows' squares add up to 2 where four stretches overlap, which is everywhere in the recording.
    for (let i = 0; i < size; i++) out[at + i] += (re[i] * window[i]) / 2
  }
  const result = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) result[i] = out[lead + i]
  return result
}

// ---------------------------------------------------------------- filters

/** One second-order filter, as the five numbers that define it. */
export interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** The usual filter shapes (from Robert Bristow-Johnson's "Audio EQ Cookbook" formulas). */
export function biquad(type: 'highpass' | 'lowshelf' | 'highshelf' | 'peaking', hz: number, sampleRate: number, gainDb = 0, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate
  const cos = Math.cos(w)
  const sin = Math.sin(w)
  const alpha = sin / (2 * q)
  const a = 10 ** (gainDb / 40)
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number
  if (type === 'highpass') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = (1 + cos) / 2
    a0 = 1 + alpha
    a1 = -2 * cos
    a2 = 1 - alpha
  } else if (type === 'peaking') {
    b0 = 1 + alpha * a
    b1 = -2 * cos
    b2 = 1 - alpha * a
    a0 = 1 + alpha / a
    a1 = -2 * cos
    a2 = 1 - alpha / a
  } else {
    const root = 2 * Math.sqrt(a) * alpha
    const sign = type === 'lowshelf' ? 1 : -1
    b0 = a * (a + 1 - sign * (a - 1) * cos + root)
    b1 = sign * 2 * a * (a - 1 - sign * (a + 1) * cos)
    b2 = a * (a + 1 - sign * (a - 1) * cos - root)
    a0 = a + 1 + sign * (a - 1) * cos + root
    a1 = -sign * 2 * (a - 1 + sign * (a + 1) * cos)
    a2 = a + 1 + sign * (a - 1) * cos - root
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
}

/** Pass samples through a filter, in place. */
export function runBiquad(samples: Float32Array, filter: Biquad): Float32Array {
  const { b0, b1, b2, a1, a2 } = filter
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    samples[i] = y
  }
  return samples
}

/**
 * Shape the tone, in place: rumble below the voice is always cut; `tone`
 * leans the rest warmer and darker (-1) or clearer and brighter (+1).
 */
export function shapeTone(samples: Float32Array, sampleRate: number, tone: number): Float32Array {
  runBiquad(samples, biquad('highpass', 80, sampleRate))
  if (tone === 0) return samples
  runBiquad(samples, biquad('lowshelf', 180, sampleRate, -2 * tone))
  runBiquad(samples, biquad('peaking', 3200, sampleRate, 3 * tone, 0.9))
  runBiquad(samples, biquad('highshelf', 9000, sampleRate, 4 * tone))
  return samples
}

// ---------------------------------------------------------------- harsh "s" sounds

/** Where "s", "sh" and "t" sounds live: above this, in Hz. */
const SIBILANCE_HZ = 5000

/**
 * Soften harsh "s" sounds, in place. The sound is split in two at 5 kHz. When
 * the top part is a large share of the whole (which it is during an "s" and
 * hardly ever during a sung vowel), the top part alone is turned down, by up
 * to 12 dB at full `strength`. The rest of the voice is never touched.
 */
export function deEss(samples: Float32Array, sampleRate: number, strength: number): Float32Array {
  if (!(strength > 0) || sampleRate < SIBILANCE_HZ * 2.5) return samples
  const top = runBiquad(samples.slice(), biquad('highpass', SIBILANCE_HZ, sampleRate))
  const attack = Math.exp(-1 / (sampleRate * 0.001))
  const release = Math.exp(-1 / (sampleRate * 0.05))
  // The top part has to be more than this share of the whole before anything happens.
  const share = 0.4
  const most = fromDb(-12 * strength)
  let topLevel = 0
  let allLevel = 0
  for (let i = 0; i < samples.length; i++) {
    const high = Math.abs(top[i])
    const whole = Math.abs(samples[i])
    topLevel = high > topLevel ? attack * topLevel + (1 - attack) * high : release * topLevel + (1 - release) * high
    allLevel = whole > allLevel ? attack * allLevel + (1 - attack) * whole : release * allLevel + (1 - release) * whole
    const ratio = topLevel / (allLevel + 1e-9)
    // Past the share, the top is turned down in step with how far past it is.
    const gain = ratio > share && topLevel > 1e-4 ? Math.max(most, (share / ratio) ** (2 * strength)) : 1
    samples[i] -= (1 - gain) * top[i]
  }
  return samples
}

// ---------------------------------------------------------------- loud and quiet

/** How loud the singing itself is: the level of the louder half of the recording, in dB below full scale. */
export function singingLevelDb(samples: Float32Array, sampleRate: number): number {
  const block = Math.max(1, Math.round(sampleRate * 0.05))
  const levels: number[] = []
  for (let at = 0; at + block <= samples.length; at += block) {
    let sum = 0
    for (let i = at; i < at + block; i++) sum += samples[i] * samples[i]
    if (sum > 0) levels.push(sum / block)
  }
  if (!levels.length) return -Infinity
  levels.sort((a, b) => a - b)
  const upper = levels.slice(Math.floor(levels.length / 2))
  return 10 * Math.log10(upper.reduce((sum, level) => sum + level, 0) / upper.length)
}

/**
 * Bring loud and quiet passages closer together, in place: a compressor.
 * Sound above a threshold is turned down, the more so the further above it
 * is; everything is then turned up a little to make up for it. The threshold
 * is set from how loud this recording's singing is, so a quiet microphone and
 * a loud one are treated alike. It reacts to the sound as it arrives, without
 * looking ahead, so it adds no delay.
 */
export function compress(samples: Float32Array, sampleRate: number, strength: number): Float32Array {
  const level = singingLevelDb(samples, sampleRate)
  if (!(strength > 0) || !Number.isFinite(level)) return samples
  const threshold = level + 2 - 10 * strength
  const ratio = 1.5 + 4.5 * strength
  const knee = 6
  const attack = Math.exp(-1 / (sampleRate * 0.004))
  const release = Math.exp(-1 / (sampleRate * 0.14))
  /** How many dB to turn down a sound at `db`. */
  const reduce = (db: number): number => {
    const over = db - threshold
    if (over <= -knee / 2) return 0
    if (over >= knee / 2) return over * (1 - 1 / ratio)
    return ((over + knee / 2) ** 2 / (2 * knee)) * (1 - 1 / ratio)
  }
  // Made up for by half of what the singing's usual peaks lose.
  const makeup = fromDb(reduce(level + 9) / 2)
  let follower = 0
  for (let i = 0; i < samples.length; i++) {
    const size = Math.abs(samples[i])
    follower = size > follower ? attack * follower + (1 - attack) * size : release * follower + (1 - release) * size
    const cut = follower > 1e-6 ? reduce(toDb(follower)) : 0
    samples[i] *= makeup * (cut > 0 ? fromDb(-cut) : 1)
  }
  return samples
}

// ---------------------------------------------------------------- the whole dry chain

/**
 * Everything but the reverb and echo, in order: noise out, tone shaped, "s"
 * sounds softened, loud and quiet brought together. Returns a new array the
 * same length as the recording.
 *
 * `cleaned` lets a caller keep the noise-removed sound between calls: taking
 * the noise out is the slow part, and only the noise setting changes it.
 */
export function polishDry(samples: Float32Array, sampleRate: number, settings: PolishSettings, cleaned?: { strength: number; samples: Float32Array } | null): { samples: Float32Array; cleaned: { strength: number; samples: Float32Array } } {
  const kept = cleaned && cleaned.strength === settings.denoise && cleaned.samples.length === samples.length ? cleaned : { strength: settings.denoise, samples: denoise(samples, sampleRate, settings.denoise) }
  const out = kept.samples.slice()
  shapeTone(out, sampleRate, settings.tone)
  deEss(out, sampleRate, settings.deEss)
  compress(out, sampleRate, settings.compress)
  return { samples: out, cleaned: kept }
}

// ---------------------------------------------------------------- the final level

/** The loudness a polished voice is brought to (in LUFS, the unit streaming services use). */
export const POLISH_LOUDNESS = -16
/** No sample of a polished voice passes this. */
export const POLISH_CEILING = 0.97
const POLISH_KNEE = 0.8

/**
 * Set the finished level, in place, on every channel alike. With `normalise`,
 * the voice is brought to a usual loudness; either way, peaks that would pass
 * the ceiling are bent over rather than cut off. Returns the gain applied
 * before the peaks were dealt with.
 */
export function finishLevels(channels: Float32Array[], sampleRate: number, normalise: boolean): number {
  let gain = 1
  if (normalise) {
    const measured = loudness(channels, sampleRate)
    if (measured != null) gain = Math.min(fromDb(30), fromDb(POLISH_LOUDNESS - measured))
  }
  const room = POLISH_CEILING - POLISH_KNEE
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i] * gain
      const size = Math.abs(value)
      samples[i] = size <= POLISH_KNEE ? value : Math.sign(value) * (POLISH_KNEE + room * Math.tanh((size - POLISH_KNEE) / room))
    }
  }
  return gain
}
