import { semitonesOff } from './pitch'
import type { Note } from './types'

/**
 * Working out the microphone delay from the singing itself.
 *
 * A voice reaches the scoring late: through the microphone, the pitch
 * detector, and (with a Bluetooth speaker or a TV) a slow trip out as well.
 * If scoring looks for the voice at the wrong moment, the start and end of
 * every note are judged against the note next door.
 *
 * So after a song this tries every delay from 0 to half a second (longer for
 * phones) and counts,
 * for each, how much of the singing would have landed on its note. The delay
 * where the most lands is the one the room really has. Singers are not
 * metronomes, so one song only moves the setting part of the way.
 */

export const AUTO_DELAY_KEY = 'micDelayAuto'
export const MAX_DELAY_MS = 500
/** Phones run later than the computer's own microphones: their pitch comes over the network. */
export const MAX_PHONE_DELAY_MS = 800
const STEP_MS = 10
/** Singing within this many semitones of the note counts as on it. */
const ON_NOTE = 1
/** Less sung pitch than this, in seconds, is too little to go on. */
const MIN_SECONDS = 6
/** If even the best delay puts less than this share on the notes, the singer was not following them. */
const MIN_SHARE = 0.4
/** Delays this close to the best (in share of singing) count as just as good. */
const NEAR_BEST = 0.004
/** If that many delays are all as good as each other, the song said nothing about timing. */
const MAX_PLATEAU_MS = 220
/** Keep at most this many readings: ten minutes at 60 a second. */
const MAX_FRAMES = 36000

/** How far one song may move the setting: this share of the way, and no further than MAX_STEP_MS. */
const TRUST = 0.6
const MAX_STEP_MS = 80
/** A difference smaller than this is not worth changing anything for. */
const DEAD_BAND_MS = 15

/** A microphone delay that was moved to fit the singing: which kind of microphone, and from what to what (ms). */
export interface TimingChange {
  kind: 'mic' | 'phone'
  from: number
  to: number
}

export interface DelayFinding {
  /** The delay at which the most singing lands on its note. */
  delayMs: number
  /** Share of the singing on its note at that delay, 0-1. */
  share: number
}

export class DelayFinder {
  private readonly times: number[] = []
  private readonly pitches: number[] = []
  private readonly lengths: number[] = []
  /** Seconds of sung pitch heard so far. */
  seconds = 0

  /** @param maxMs the longest delay worth considering for this kind of microphone */
  constructor(private readonly maxMs = MAX_DELAY_MS) {}

  /**
   * One reading of a voice.
   * @param time where the song was, as heard, when the reading was taken (seconds)
   * @param midi the pitch that was heard
   * @param dt   how long the reading stands for (seconds): screens redraw at different rates
   */
  push(time: number, midi: number, dt: number): void {
    if (this.times.length >= MAX_FRAMES) return
    this.times.push(time)
    this.pitches.push(midi)
    this.lengths.push(dt)
    this.seconds += dt
  }

  /** For each delay from 0 to the longest considered, in steps of STEP_MS: the share of the singing that lands on its note. */
  shares(notes: Note[]): number[] {
    const count = this.times.length
    const shares: number[] = []
    for (let delay = 0; delay <= this.maxMs; delay += STEP_MS) {
      let on = 0
      let index = 0
      for (let frame = 0; frame < count; frame++) {
        const at = this.times[frame] - delay / 1000
        // Readings arrive in order, so the note being sung only ever moves forward.
        while (index < notes.length - 1 && notes[index].t + notes[index].d <= at) index++
        const note = notes[index]
        if (at >= note.t && at < note.t + note.d && Math.abs(semitonesOff(this.pitches[frame], note.p)) <= ON_NOTE) on += this.lengths[frame]
      }
      shares.push(this.seconds > 0 ? on / this.seconds : 0)
    }
    return shares
  }

  /** The delay that fits this singing best, or null if the song cannot say. */
  find(notes: Note[]): DelayFinding | null {
    if (this.seconds < MIN_SECONDS || notes.length === 0) return null
    const shares = this.shares(notes)
    const best = Math.max(...shares)
    if (best < MIN_SHARE) return null
    // Notes are long, so several delays in a row score the same: the truth is in the middle of them.
    const good = shares.map((share, step) => ({ share, step })).filter(({ share }) => share >= best - NEAR_BEST)
    const first = good[0].step
    const last = good[good.length - 1].step
    if ((last - first) * STEP_MS > MAX_PLATEAU_MS) return null
    return { delayMs: Math.round(((first + last) / 2) * STEP_MS), share: best }
  }
}

/**
 * The delay to use next, given the one in use and what the last song found.
 * Returns `current` unchanged when the two already agree.
 */
export function nextDelay(current: number, found: number, maxMs = MAX_DELAY_MS): number {
  const gap = found - current
  if (Math.abs(gap) < DEAD_BAND_MS) return current
  const step = Math.max(-MAX_STEP_MS, Math.min(MAX_STEP_MS, gap * TRUST))
  return Math.max(0, Math.min(maxMs, Math.round((current + step) / 5) * 5))
}
