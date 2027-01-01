import { semitonesOff } from './pitch'
import type { Note } from './types'

/** How strictly pitch is judged. Hard is the standard game; easy is for a relaxed night. */
export const SCORING_MODES = ['easy', 'hard'] as const
export type ScoringMode = (typeof SCORING_MODES)[number]

/** What the room has chosen: no scoring at all, or one of the modes. */
export const SCORING_CHOICES = ['off', ...SCORING_MODES] as const
export type ScoringChoice = (typeof SCORING_CHOICES)[number]
/** What a fresh install starts with. */
export const DEFAULT_SCORING: ScoringChoice = 'easy'

/**
 * How close to the note counts, in semitones (in any octave).
 * Up to `full` earns everything; from there the credit runs out at `none`.
 */
const WINDOW: Record<ScoringMode, { full: number; none: number }> = {
  easy: { full: 2, none: 3 },
  hard: { full: 1, none: 1 },
}

/** In easy mode, coming in up to this late on a note is forgiven once you are on it. */
export const EASY_LATE_GRACE = 0.3

/** How far the drawn voice is pulled onto the bar in easy mode: 0 = not at all, 1 = all the way. */
const MAGNET_STRENGTH = 0.85

/**
 * How much credit one instant of singing earns, from 0 (miss) to 1 (perfect).
 *
 * This is the heart of how the game feels. It is called about 60 times a
 * second while a note bar is under the cursor.
 *
 * @param sungMidi   the singer's pitch right now, or null if no pitch was heard
 * @param targetMidi the pitch of the note bar being sung
 * @param mode       hard: within one semitone counts, everything else doesn't.
 *                   easy: within two counts in full, fading to nothing at three.
 *
 * The numbers live in WINDOW above; see README.md under "Tuning the scoring".
 */
export function judgeFrame(sungMidi: number | null, targetMidi: number, mode: ScoringMode = 'hard'): number {
  if (sungMidi == null) return 0
  const off = Math.abs(semitonesOff(sungMidi, targetMidi))
  const { full, none } = WINDOW[mode]
  if (off <= full) return 1
  return off < none ? (none - off) / (none - full) : 0
}

/**
 * Where the pitch panel draws a voice, given the bar it is aiming at.
 *
 * Hard mode shows the voice exactly where it is. Easy mode is magnetic: a
 * voice inside the easy window is pulled most of the way onto the bar, and the
 * pull lets go smoothly toward the edge so the line never jumps.
 */
export function magnetise(sungMidi: number, targetMidi: number, mode: ScoringMode): number {
  const off = semitonesOff(sungMidi, targetMidi)
  if (mode !== 'easy') return targetMidi + off
  return targetMidi + off * (1 - MAGNET_STRENGTH * judgeFrame(sungMidi, targetMidi, 'easy'))
}

/** Within this many semitones of the note, the hint says the voice is on pitch. */
const ON_PITCH_SEMITONES = 0.5

export type PitchHint = 'flat' | 'on' | 'sharp'

/**
 * With scoring off there is no pitch map, only this: is the voice under the
 * note, on it, or over it (in any octave)? Null when no pitch was heard.
 */
export function pitchHint(sungMidi: number | null, targetMidi: number): PitchHint | null {
  if (sungMidi == null) return null
  const off = semitonesOff(sungMidi, targetMidi)
  return Math.abs(off) <= ON_PITCH_SEMITONES ? 'on' : off < 0 ? 'flat' : 'sharp'
}

/** A note counts as "hit" once the singer earned this share of it. */
export const NOTE_HIT_SHARE = 0.5

export interface NoteResult {
  /** Seconds of this note that have been judged so far. */
  judged: number
  /** Easy mode: seconds missed at the very start, given back once the singer gets on the note. */
  late: number
  /** Credit earned, in seconds (judged time weighted by `judgeFrame`). */
  earned: number
}

export interface ScoreSummary {
  /** 0-100. */
  score: number
  notesHit: number
  notesTotal: number
  bestStreak: number
  /** Average distance from the note while singing; + is sharp, - is flat. */
  averageOffset: number
}

/**
 * Keeps score for one performance.
 *
 * Feed it the singer's pitch every animation frame with `update`. It works
 * out which note bar that moment belongs to and records the credit.
 */
export class ScoreKeeper {
  readonly results: NoteResult[]
  private cursor = 0
  /** The time `noteAt` was last asked about. */
  private asked = -Infinity
  private offsetSum = 0
  private offsetCount = 0

  constructor(
    readonly notes: Note[],
    readonly mode: ScoringMode = 'hard',
  ) {
    this.results = notes.map(() => ({ judged: 0, earned: 0, late: 0 }))
  }

  /** Index of the note sounding at `time`, or -1 between notes. */
  noteAt(time: number): number {
    const { notes } = this
    // The cursor only ever has to go back when time does (a rewind, or a second voice heard a moment
    // behind the first). Going forward it carries on from where it was, so a whole song is one pass
    // over the notes however many readings there are.
    if (time < this.asked) this.cursor = 0
    this.asked = time
    while (this.cursor < notes.length && notes[this.cursor].t + notes[this.cursor].d <= time) this.cursor++
    const note = notes[this.cursor]
    return note && note.t <= time ? this.cursor : -1
  }

  /**
   * Record `dt` seconds of singing at `time`. Returns the credit given
   * (0-1), or null if no note was sounding.
   */
  update(time: number, dt: number, sungMidi: number | null): number | null {
    const index = this.noteAt(time)
    if (index < 0) return null
    const note = this.notes[index]
    const credit = judgeFrame(sungMidi, note.p, this.mode)
    const result = this.results[index]
    const slice = Math.min(dt, note.d - result.judged)
    if (slice > 0) {
      result.judged += slice
      result.earned += slice * credit
      // Easy mode forgives a late start: what was missed in the first moments
      // of a note is given back the instant the singer lands on it.
      if (this.mode === 'easy' && time - note.t <= EASY_LATE_GRACE) {
        if (credit > 0) {
          result.earned += result.late * credit
          result.late = 0
        } else if (result.earned === 0) {
          result.late += slice
        }
      }
    }
    if (sungMidi != null) {
      this.offsetSum += semitonesOff(sungMidi, note.p)
      this.offsetCount++
    }
    return credit
  }

  /**
   * The song has been wound back to `time`: forget what was sung from there
   * on, so that those notes are judged afresh when they come round again.
   */
  rewindTo(time: number): void {
    this.notes.forEach((note, index) => {
      if (note.t + note.d > time) this.results[index] = { judged: 0, earned: 0, late: 0 }
    })
    this.cursor = 0
    this.asked = -Infinity
  }

  /** Share of a note earned so far, 0-1. */
  share(index: number): number {
    const note = this.notes[index]
    return note.d > 0 ? Math.min(this.results[index].earned / note.d, 1) : 0
  }

  /** Score over the notes that have gone by at `time` (all of them by default). */
  summary(time = Infinity): ScoreSummary {
    let earned = 0
    let possible = 0
    let notesHit = 0
    let notesTotal = 0
    let streak = 0
    let bestStreak = 0
    this.notes.forEach((note, index) => {
      if (note.t + note.d > time) return
      notesTotal++
      possible += note.d
      earned += Math.min(this.results[index].earned, note.d)
      if (this.share(index) >= NOTE_HIT_SHARE) {
        notesHit++
        streak++
        bestStreak = Math.max(bestStreak, streak)
      } else {
        streak = 0
      }
    })
    return {
      score: possible > 0 ? (100 * earned) / possible : 0,
      notesHit,
      notesTotal,
      bestStreak,
      averageOffset: this.offsetCount ? this.offsetSum / this.offsetCount : 0,
    }
  }
}
