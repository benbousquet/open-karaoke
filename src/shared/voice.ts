/**
 * A closer look at the voice itself: how loud, what kind of tone, where the
 * pitch tends to land, and how promptly notes begin.
 *
 * The score says how well the notes were hit. This says what the voice was
 * doing while it hit them, which is where the advice comes from.
 */

import { semitonesOff } from './pitch'
import type { Note } from './types'

// ---------------------------------------------------------------- one moment of sound

/** What a microphone measured in one instant of singing. */
export interface VoiceSound {
  /** Loudness in decibels below the loudest the microphone can take (0 = full, -60 = very quiet). */
  db: number
  /** Where the sound's energy sits, in Hz. Higher is a brighter tone. */
  centroid: number
  /** Energy around 2-4 kHz against everything below, in dB. Higher is a voice that carries. */
  ring: number
  /** How cleanly the waveform repeats, 0-1. Breathy singing scores lower. */
  clarity: number
  /** The signal hit the microphone's ceiling. */
  clipped: boolean
}

let windowCurve = new Float32Array(0)
let real = new Float32Array(0)
let imaginary = new Float32Array(0)

/** In-place fast Fourier transform; the length must be a power of two. */
function transform(re: Float32Array, im: Float32Array): void {
  const size = re.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const swap = re[i]
      re[i] = re[j]
      re[j] = swap
    }
  }
  for (let span = 2; span <= size; span <<= 1) {
    const angle = (-2 * Math.PI) / span
    const stepRe = Math.cos(angle)
    const stepIm = Math.sin(angle)
    for (let start = 0; start < size; start += span) {
      let turnRe = 1
      let turnIm = 0
      for (let k = 0; k < span >> 1; k++) {
        const a = start + k
        const b = a + (span >> 1)
        const partRe = re[b] * turnRe - im[b] * turnIm
        const partIm = re[b] * turnIm + im[b] * turnRe
        re[b] = re[a] - partRe
        im[b] = im[a] - partIm
        re[a] += partRe
        im[a] += partIm
        const next = turnRe * stepRe - turnIm * stepIm
        turnIm = turnRe * stepIm + turnIm * stepRe
        turnRe = next
      }
    }
  }
}

/**
 * Loudness and tone of a short stretch of sound.
 *
 * `samples` must be a power of two long (2048 is what the microphone uses).
 * The tone comes from the spectrum: a Fourier transform splits the sound into
 * its frequencies, and the measures below ask where the energy is.
 */
export function measureSound(samples: Float32Array, sampleRate: number): Omit<VoiceSound, 'clarity'> {
  const size = samples.length
  if (windowCurve.length !== size) {
    windowCurve = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)))
    real = new Float32Array(size)
    imaginary = new Float32Array(size)
  }
  let energy = 0
  let peak = 0
  for (let i = 0; i < size; i++) {
    energy += samples[i] * samples[i]
    peak = Math.max(peak, Math.abs(samples[i]))
    real[i] = samples[i] * windowCurve[i]
    imaginary[i] = 0
  }
  transform(real, imaginary)

  const hzPerBin = sampleRate / size
  let weighted = 0
  let total = 0
  let low = 0
  let high = 0
  for (let bin = Math.ceil(80 / hzPerBin); bin < size / 2; bin++) {
    const hz = bin * hzPerBin
    if (hz > 8000) break
    const power = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
    const strength = Math.sqrt(power)
    weighted += hz * strength
    total += strength
    if (hz < 2000) low += power
    else if (hz < 4000) high += power
  }
  return {
    db: 10 * Math.log10(Math.max(energy / size, 1e-10)),
    centroid: total > 0 ? weighted / total : 0,
    ring: low > 0 ? 10 * Math.log10(Math.max(high, 1e-12) / low) : -60,
    clipped: peak >= 0.985,
  }
}

// ---------------------------------------------------------------- the whole performance

/** The edges of the pitch chart's columns, in cents off the note. */
export const PITCH_EDGES = [-70, -50, -30, -10, 10, 30, 50, 70]
/** How many points the volume curve has. */
export const VOLUME_POINTS = 48

/** Notes this long are checked for fading. */
const LONG_NOTE_SECONDS = 1
/** Singing further than this from the note is a different note, not an inaccurate one. It also makes the chart's end columns about as wide as the rest. */
const NEAR_SEMITONES = 1
/** Less sound than this is too little to describe a voice from. */
const MIN_SECONDS = 3

/**
 * Where each measure's scale runs from and to; `scale()` places a value
 * between them. Set from the separated lead vocals of four commercial
 * recordings, whose averages ran: brightness 1260-1850 Hz, ring -29 to -17 dB,
 * clarity 0.93-0.97, soft-to-loud 8-13 dB. A home microphone will read a
 * little duller than a studio one.
 */
const SCALES = {
  /** Hz, compared on a ratio scale: each doubling is the same step. */
  brightness: [850, 2300],
  /** dB */
  ring: [-32, -12],
  clarity: [0.9, 0.985],
  /** dB between quiet and loud passages */
  dynamics: [3, 14],
} as const

function scale(value: number, [from, to]: readonly [number, number], ratio = false): number {
  const share = ratio ? Math.log(value / from) / Math.log(to / from) : (value - from) / (to - from)
  return Math.min(Math.max(share, 0), 1)
}

export interface VoiceReport {
  /** Seconds of singing that were measured. */
  seconds: number
  /** Loudness. Null when only phones were used: they send pitch, not sound. */
  volume: {
    /** dB of the quiet and the loud passages (the 10th and 90th percentile). */
    quiet: number
    loud: number
    /** loud - quiet. */
    range: number
    /** 0-100: how much use was made of soft and loud. */
    dynamics: number
    /** Loudness through the song, 0-1 from this singer's softest to loudest; null where nothing was sung. */
    curve: (number | null)[]
    /** Whether the microphone was getting a healthy signal. */
    level: 'low' | 'good' | 'hot'
    /** dB louder on the song's high notes than its low ones (negative: quieter). Null if either was missing. */
    highLift: number | null
    /** dB change from the start to the end of long notes; negative means they fade. Null with no long notes. */
    fade: number | null
  } | null
  /** Each 0-1. Null when only phones were used. */
  tone: {
    /** 0 warm and dark, 1 bright. */
    brightness: number
    /** 0 airy and breathy, 1 clear. */
    clarity: number
    /** 0 mellow, 1 ringing: the edge that lets a voice carry over music. */
    ring: number
  } | null
  pitch: {
    /** Average distance from the note in cents: + sharp, - flat. */
    cents: number
    /** The same on the song's highest third of notes and lowest third. Null if too little was sung there. */
    highCents: number | null
    lowCents: number | null
    /** Share of singing in each column of the chart, flat to sharp (PITCH_EDGES + 1 columns). */
    spread: number[]
    /** Share of singing within 30 cents of the note. */
    inTune: number
    /** The lowest and highest notes actually sung, as MIDI numbers. */
    lowest: number
    highest: number
  } | null
  timing: {
    /** How long after a note begins the voice arrives on it, on average, in milliseconds. */
    lagMs: number
  } | null
}

function percentile(sorted: number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(share * (sorted.length - 1))))]
}

/** Gathers what the voice does over one performance. Feed it every frame. */
export class VoiceProfile {
  private readonly registers: ('low' | 'mid' | 'high')[]
  private readonly loudness: { time: number; db: number }[] = []
  private readonly firstOn: (number | null)[]
  private readonly longNotes = new Map<number, { early: number[]; late: number[] }>()
  private readonly spread = new Array<number>(PITCH_EDGES.length + 1).fill(0)
  private readonly sungAt = new Float32Array(128)
  private readonly cents = { all: { sum: 0, time: 0 }, low: { sum: 0, time: 0 }, mid: { sum: 0, time: 0 }, high: { sum: 0, time: 0 } }
  private readonly level = { low: { sum: 0, time: 0 }, mid: { sum: 0, time: 0 }, high: { sum: 0, time: 0 } }
  private centroidLog = 0
  private ring = 0
  private clarity = 0
  private heard = 0
  private clipped = 0
  private seconds = 0

  constructor(private readonly notes: Note[]) {
    // Which third of the song's range each note is in.
    const pitches = notes.map((note) => note.p).sort((a, b) => a - b)
    const lowTop = pitches.length ? percentile(pitches, 1 / 3) : 0
    const highBottom = pitches.length ? percentile(pitches, 2 / 3) : 0
    this.registers = notes.map((note) => (lowTop === highBottom ? 'mid' : note.p <= lowTop ? 'low' : note.p >= highBottom ? 'high' : 'mid'))
    this.firstOn = notes.map(() => null)
  }

  /**
   * @param midi      the pitch being sung, or null
   * @param noteIndex the note sounding at `time`, or -1
   * @param sound     what the microphone measured, or null for a phone (pitch only)
   */
  push(time: number, dt: number, midi: number | null, noteIndex: number, sound: VoiceSound | null): void {
    if (midi == null) return
    this.seconds += dt
    const note = noteIndex >= 0 ? this.notes[noteIndex] : null
    const off = note ? semitonesOff(midi, note.p) : null
    const register = note ? this.registers[noteIndex] : null

    if (note && off != null && register && Math.abs(off) <= NEAR_SEMITONES) {
      const cents = off * 100
      const column = PITCH_EDGES.findIndex((edge) => cents < edge)
      this.spread[column < 0 ? PITCH_EDGES.length : column] += dt
      this.cents.all.sum += cents * dt
      this.cents.all.time += dt
      this.cents[register].sum += cents * dt
      this.cents[register].time += dt
      if (Math.abs(off) <= 1) {
        this.firstOn[noteIndex] ??= time
        const sung = Math.round(midi)
        if (sung >= 0 && sung < 128) this.sungAt[sung] += dt
      }
    }

    if (!sound) return
    this.heard += dt
    this.loudness.push({ time, db: sound.db })
    this.centroidLog += Math.log(Math.max(sound.centroid, 1)) * dt
    this.ring += sound.ring * dt
    this.clarity += sound.clarity * dt
    if (sound.clipped) this.clipped += dt
    if (register) {
      this.level[register].sum += sound.db * dt
      this.level[register].time += dt
    }
    if (note && note.d >= LONG_NOTE_SECONDS) {
      const place = (time - note.t) / note.d
      const held = this.longNotes.get(noteIndex) ?? { early: [], late: [] }
      if (place < 1 / 3) held.early.push(sound.db)
      else if (place >= 2 / 3) held.late.push(sound.db)
      this.longNotes.set(noteIndex, held)
    }
  }

  report(): VoiceReport {
    const mean = (bucket: { sum: number; time: number }, least = 1.5) => (bucket.time >= least ? bucket.sum / bucket.time : null)

    let volume: VoiceReport['volume'] = null
    let tone: VoiceReport['tone'] = null
    if (this.heard >= MIN_SECONDS && this.loudness.length > 20) {
      const sorted = this.loudness.map((frame) => frame.db).sort((a, b) => a - b)
      const quiet = percentile(sorted, 0.1)
      const loud = percentile(sorted, 0.9)
      const range = loud - quiet

      // The curve covers the sung part of the song, softest to loudest for this singer.
      const begin = this.notes[0]?.t ?? this.loudness[0].time
      const lastNote = this.notes[this.notes.length - 1]
      const end = Math.max(lastNote ? lastNote.t + lastNote.d : 0, begin + 1)
      const sums = new Array<number>(VOLUME_POINTS).fill(0)
      const counts = new Array<number>(VOLUME_POINTS).fill(0)
      for (const frame of this.loudness) {
        const point = Math.floor(((frame.time - begin) / (end - begin)) * VOLUME_POINTS)
        if (point < 0 || point >= VOLUME_POINTS) continue
        sums[point] += frame.db
        counts[point]++
      }
      const floor = quiet - 2
      const ceiling = Math.max(loud + 1.5, floor + 6)
      const raw = sums.map((sum, point) => (counts[point] >= 3 ? Math.min(Math.max((sum / counts[point] - floor) / (ceiling - floor), 0), 1) : null))
      // Each point leans on its neighbours a little, so the curve shows phrases rather than syllables.
      const curve = raw.map((value, point) => {
        if (value == null) return null
        const before = raw[point - 1] ?? value
        const after = raw[point + 1] ?? value
        return (before + 2 * value + after) / 4
      })

      const fades: number[] = []
      for (const held of this.longNotes.values()) {
        if (held.early.length < 5 || held.late.length < 5) continue
        const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
        fades.push(average(held.late) - average(held.early))
      }
      const high = mean(this.level.high)
      const low = mean(this.level.low)
      const median = percentile(sorted, 0.5)

      volume = {
        quiet,
        loud,
        range,
        dynamics: 100 * scale(range, SCALES.dynamics),
        curve,
        level: this.clipped / this.heard > 0.02 ? 'hot' : median < -42 ? 'low' : 'good',
        highLift: high != null && low != null ? high - low : null,
        fade: fades.length ? fades.reduce((sum, value) => sum + value, 0) / fades.length : null,
      }
      tone = {
        brightness: scale(Math.exp(this.centroidLog / this.heard), SCALES.brightness, true),
        clarity: scale(this.clarity / this.heard, SCALES.clarity),
        ring: scale(this.ring / this.heard, SCALES.ring),
      }
    }

    let pitch: VoiceReport['pitch'] = null
    if (this.cents.all.time >= MIN_SECONDS) {
      const total = this.spread.reduce((sum, value) => sum + value, 0)
      const spread = this.spread.map((value) => value / total)
      // A note counts as sung once a quarter second was spent on it: stray readings don't set the range.
      let lowest = -1
      let highest = -1
      for (let midi = 0; midi < 128; midi++) {
        if (this.sungAt[midi] < 0.25) continue
        if (lowest < 0) lowest = midi
        highest = midi
      }
      const middle = PITCH_EDGES.length / 2
      pitch = {
        cents: this.cents.all.sum / this.cents.all.time,
        highCents: mean(this.cents.high),
        lowCents: mean(this.cents.low),
        spread,
        inTune: spread[middle - 1] + spread[middle] + spread[middle + 1],
        lowest: lowest < 0 ? 0 : lowest,
        highest: highest < 0 ? 0 : highest,
      }
    }

    let lag = 0
    let entries = 0
    this.notes.forEach((note, index) => {
      const first = this.firstOn[index]
      if (first == null) return
      lag += Math.max(first - note.t, 0)
      entries++
    })

    return { seconds: this.seconds, volume, tone, pitch, timing: entries >= 4 ? { lagMs: (1000 * lag) / entries } : null }
  }
}

// ---------------------------------------------------------------- putting it into words

export type ToneColour = 'warm' | 'balanced' | 'bright'
export type ToneTexture = 'airy' | 'smooth' | 'clear'

/** The two words that sum a tone up: its colour and its texture. */
export function describeTone(tone: NonNullable<VoiceReport['tone']>): { colour: ToneColour; texture: ToneTexture } {
  return {
    colour: tone.brightness < 0.36 ? 'warm' : tone.brightness > 0.64 ? 'bright' : 'balanced',
    texture: tone.clarity < 0.36 ? 'airy' : tone.clarity > 0.64 ? 'clear' : 'smooth',
  }
}

export type VoiceNoteKind =
  | 'tooClose'
  | 'tooQuiet'
  | 'sharp'
  | 'flat'
  | 'highFlat'
  | 'lowSharp'
  | 'inTune'
  | 'level'
  | 'dynamic'
  | 'fading'
  | 'late'
  | 'onTime'
  | 'carries'

export interface VoiceNote {
  kind: VoiceNoteKind
  /** `good`: something to keep doing. `try`: something to work on. */
  tone: 'good' | 'try'
  /** A number to show in the sentence, already rounded. */
  n?: number
}

/**
 * The few things worth saying about this performance: at most `limit`, and
 * never all criticism when there is something to praise.
 *
 * Which observations make the cut, and where their thresholds sit, is a
 * matter of taste: this is the place to change what the coach cares about.
 */
export function voiceNotes(report: VoiceReport, limit = 3): VoiceNote[] {
  const good: VoiceNote[] = []
  const tries: VoiceNote[] = []
  const { volume, tone, pitch, timing } = report

  // A bad signal comes first: it spoils every other measurement.
  if (volume?.level === 'hot') tries.push({ kind: 'tooClose', tone: 'try' })
  if (volume?.level === 'low') tries.push({ kind: 'tooQuiet', tone: 'try' })

  if (pitch) {
    if (Math.abs(pitch.cents) >= 15) tries.push({ kind: pitch.cents > 0 ? 'sharp' : 'flat', tone: 'try', n: Math.round(Math.abs(pitch.cents)) })
    else if (pitch.highCents != null && pitch.highCents <= -20) tries.push({ kind: 'highFlat', tone: 'try', n: Math.round(-pitch.highCents) })
    else if (pitch.lowCents != null && pitch.lowCents >= 20) tries.push({ kind: 'lowSharp', tone: 'try', n: Math.round(pitch.lowCents) })
    if (pitch.inTune >= 0.6) good.push({ kind: 'inTune', tone: 'good', n: Math.round(pitch.inTune * 100) })
  }
  if (volume) {
    if (volume.range >= 9) good.push({ kind: 'dynamic', tone: 'good', n: Math.round(volume.range) })
    else if (volume.range < 5) tries.push({ kind: 'level', tone: 'try', n: Math.round(volume.range) })
    if (volume.fade != null && volume.fade <= -4) tries.push({ kind: 'fading', tone: 'try', n: Math.round(-volume.fade) })
  }
  if (timing) {
    if (timing.lagMs >= 130) tries.push({ kind: 'late', tone: 'try', n: Math.round(timing.lagMs / 10) * 10 })
    else if (timing.lagMs <= 60) good.push({ kind: 'onTime', tone: 'good' })
  }
  if (tone && tone.ring >= 0.65) good.push({ kind: 'carries', tone: 'good' })

  // One piece of praise first when there is any, then what to work on, then more praise.
  return [...good.slice(0, 1), ...tries, ...good.slice(1)].slice(0, limit)
}
