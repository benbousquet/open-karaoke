/**
 * Vocal warm-ups: finding a singer's range, fitting exercises to it, and
 * judging what was sung.
 *
 * Pitches are MIDI numbers (60 is middle C; one step is a semitone). Times
 * are seconds. Nothing here touches the microphone or the speakers: the
 * Warm up page feeds it readings and plays what it plans.
 */

/** The lowest and highest notes someone can sing, as whole semitones. */
export interface VocalRange {
  low: number
  high: number
}

// ---------------------------------------------------------------- finding a range

/** A pitch counts once it has been sung this long without wandering... */
const HELD_SECONDS = 0.25
/** ...further than this (semitones). A slow slide still counts; a squeak or a cough does not. */
const HELD_WITHIN = 2
/** Pitches outside what people sing are the pitch detector's mistakes. */
const LOWEST_VOICE = 33 // A1
const HIGHEST_VOICE = 96 // C7
/** A "range" narrower than this is one note sung twice: keep listening. */
export const SMALLEST_RANGE = 5

/**
 * Listens to someone slide from their lowest note to their highest and
 * remembers the two ends.
 */
export class RangeFinder {
  private recent: { time: number; midi: number }[] = []
  private lowest: number | null = null
  private highest: number | null = null

  /** @param midi the pitch being sung at `time`, or null for silence */
  push(time: number, midi: number | null): void {
    if (midi == null || midi < LOWEST_VOICE || midi > HIGHEST_VOICE) {
      this.recent = []
      return
    }
    this.recent.push({ time, midi })
    while (this.recent.length > 0 && time - this.recent[0].time > HELD_SECONDS) this.recent.shift()
    // Held: the last quarter second is all voice, and all of it close together.
    if (time - this.recent[0].time < HELD_SECONDS * 0.8) return
    const pitches = this.recent.map((reading) => reading.midi).sort((a, b) => a - b)
    if (pitches[pitches.length - 1] - pitches[0] > HELD_WITHIN) return
    // The ends of a steady stretch, not its middle: a slide does not wait at the bottom or the top.
    const bottom = pitches[0]
    const top = pitches[pitches.length - 1]
    if (this.lowest == null || bottom < this.lowest) this.lowest = bottom
    if (this.highest == null || top > this.highest) this.highest = top
  }

  /** The ends heard so far, to show while listening; null until a note has been held. */
  get heard(): VocalRange | null {
    return this.lowest == null || this.highest == null ? null : { low: Math.round(this.lowest), high: Math.round(this.highest) }
  }

  /** The range, once the two ends are far enough apart to be a range. */
  result(): VocalRange | null {
    const heard = this.heard
    return heard && heard.high - heard.low >= SMALLEST_RANGE ? heard : null
  }
}

/**
 * The part of a range to exercise in: the very ends are what someone can
 * reach, not where they should warm up.
 */
export function comfortable(range: VocalRange): VocalRange {
  const span = range.high - range.low
  if (span < 9) return range
  return { low: range.low + 1, high: range.high - 2 }
}

// ---------------------------------------------------------------- the exercises

export type ExerciseId = 'lipRoll' | 'siren' | 'hum' | 'scale' | 'chord'

export interface Exercise {
  id: ExerciseId
  /** `steps`: one note after another. `glide`: one unbroken slide through the pattern's pitches. */
  kind: 'steps' | 'glide'
  /**
   * Semitones above the round's starting note. The siren has none: it runs
   * the whole range, bottom to top and back.
   */
  pattern: number[]
  /** Seconds for each step, or for each leg of a glide. */
  beat: number
}

/** In the order a warm-up goes: loosest first, most exact last. */
export const EXERCISES: Exercise[] = [
  { id: 'lipRoll', kind: 'glide', pattern: [0, 7, 0], beat: 1.5 },
  { id: 'siren', kind: 'glide', pattern: [], beat: 3.2 },
  { id: 'hum', kind: 'steps', pattern: [0, 2, 4, 2, 0], beat: 0.62 },
  { id: 'scale', kind: 'steps', pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0], beat: 0.44 },
  { id: 'chord', kind: 'steps', pattern: [0, 4, 7, 12, 7, 4, 0], beat: 0.52 },
]

/** One thing to sing: a held note, or (with `to`) a slide from `p` to `to`. */
export interface WarmupNote {
  t: number
  d: number
  p: number
  to?: number
}

/** One round of an exercise: a cue to listen to, then the notes to sing. */
export interface Round {
  /** The note the round starts on. */
  root: number
  /** Notes sounded before the singing starts, to give the pitch: each with its time. */
  cue: { t: number; p: number }[]
  notes: WarmupNote[]
  /** When the round is over, rest included. */
  length: number
}

/** Time for the cue before the first note, and to breathe after the last. */
const LEAD_SECONDS = 1.2
const REST_SECONDS = 0.9
/** An exercise climbs a semitone a round, in bigger steps if that would take more rounds than this. */
const MOST_ROUNDS = 7

function roundFrom(exercise: Exercise, root: number, offsets: number[]): Round {
  const notes: WarmupNote[] = []
  if (exercise.kind === 'glide') {
    for (let leg = 0; leg + 1 < offsets.length; leg++) notes.push({ t: LEAD_SECONDS + leg * exercise.beat, d: exercise.beat, p: root + offsets[leg], to: root + offsets[leg + 1] })
  } else {
    offsets.forEach((offset, step) => notes.push({ t: LEAD_SECONDS + step * exercise.beat, d: exercise.beat, p: root + offset }))
  }
  const top = root + Math.max(...offsets)
  // Before a slide: where it starts and where it turns. Before steps: the chord they belong to.
  const cue = exercise.kind === 'glide' ? [{ t: 0, p: root }, { t: 0.45, p: top }] : [0, 4, 7].map((offset, index) => ({ t: index * 0.04, p: root + offset }))
  const last = notes[notes.length - 1]
  return { root, cue, notes, length: last.t + last.d + REST_SECONDS }
}

/**
 * The rounds of an exercise for one singer: starting at the bottom of their
 * comfortable range and climbing until the pattern's top note reaches the
 * top of it.
 */
export function planExercise(exercise: Exercise, range: VocalRange): Round[] {
  const { low, high } = comfortable(range)
  if (exercise.id === 'siren') {
    const offsets = [0, high - low, 0]
    return [roundFrom(exercise, low, offsets), roundFrom(exercise, low, offsets)]
  }
  // A pattern wider than the range is narrowed to fit: an octave leap becomes a leap to the top.
  const reach = Math.min(Math.max(...exercise.pattern), high - low)
  const offsets = exercise.pattern.map((offset) => Math.min(offset, reach))
  const highestRoot = high - reach
  const step = Math.max(1, Math.ceil((highestRoot - low) / (MOST_ROUNDS - 1)))
  const rounds: Round[] = []
  for (let root = low; root <= highestRoot; root += step) rounds.push(roundFrom(exercise, root, offsets))
  return rounds
}

/** How long a set of rounds takes, in seconds. */
export function lengthOf(rounds: Round[]): number {
  return rounds.reduce((sum, round) => sum + round.length, 0)
}

/** The pitch a note asks for at `time` (which slides, for a glide), or null outside it. */
export function targetAt(note: WarmupNote, time: number): number | null {
  if (time < note.t || time > note.t + note.d) return null
  return note.to == null ? note.p : note.p + ((note.to - note.p) * (time - note.t)) / note.d
}

// ---------------------------------------------------------------- judging

/** A reading of the singer's pitch at a moment of the round. */
export interface Sung {
  t: number
  midi: number | null
}

/** How close counts: steps are meant exactly, a slide only has to follow along. */
export const STEP_TOLERANCE = 0.9
export const GLIDE_TOLERANCE = 2.5
/** The start of each step is the guide note sounding and the voice arriving: not judged. */
const SETTLE_SHARE = 0.35
/** A step is sung if the voice was on it for this share of the rest of its time. */
const HELD_SHARE = 0.4

/** Whether `midi` is on the pitch `note` asks for at `time`. */
export function onTarget(note: WarmupNote, time: number, midi: number | null): boolean {
  const target = targetAt(note, time)
  if (target == null || midi == null) return false
  return Math.abs(midi - target) <= (note.to == null ? STEP_TOLERANCE : GLIDE_TOLERANCE)
}

export interface RoundResult {
  /** For steps: which notes were sung. For a glide: one entry per leg. */
  hits: boolean[]
  /** The share of the round sung on pitch, 0-1. */
  share: number
}

export function judgeRound(round: Round, sung: Sung[]): RoundResult {
  const hits = round.notes.map((note) => {
    const from = note.to == null ? note.t + note.d * SETTLE_SHARE : note.t
    const during = sung.filter((reading) => reading.t >= from && reading.t <= note.t + note.d)
    if (during.length === 0) return false
    const on = during.filter((reading) => onTarget(note, reading.t, reading.midi)).length
    return on / during.length >= HELD_SHARE
  })
  // A slide is judged by how much of it was followed; steps by how many were sung.
  const glide = round.notes.some((note) => note.to != null)
  if (!glide) return { hits, share: hits.filter(Boolean).length / hits.length }
  const during = sung.filter((reading) => round.notes.some((note) => reading.t >= note.t && reading.t <= note.t + note.d))
  const on = during.filter((reading) => round.notes.some((note) => onTarget(note, reading.t, reading.midi))).length
  return { hits, share: during.length === 0 ? 0 : on / during.length }
}
