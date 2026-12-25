import { semitonesOff } from './pitch'
import type { Note } from './types'

/**
 * Singing techniques the app can spot.
 *
 *  - vibrato:  a steady wobble on a held note
 *  - scoop:    sliding up into a note from below
 *  - turn:     a quick flick away from the note and straight back
 *  - fall:     letting the pitch drop away at the end of a phrase
 *  - longTone: holding a long note almost all the way through
 */
export type Technique = 'vibrato' | 'scoop' | 'turn' | 'fall' | 'longTone'

export const TECHNIQUES: Technique[] = ['vibrato', 'scoop', 'turn', 'fall', 'longTone']

export interface TechniqueEvent {
  kind: Technique
  /** Song time it was sung at, and the note it happened on. */
  time: number
  note: number
}

// A scoop starts at least this far below the note and arrives within the time limit.
const SCOOP_START = -0.7
const SCOOP_ARRIVED = -0.3
const SCOOP_SECONDS = 0.45
// A turn leaves the note by at least this much and is back within a quarter second.
const TURN_DEPTH = 0.6
const TURN_WINDOW = 0.24
const TURN_COOLDOWN = 0.4
// A fall ends at least this far below where the note was held.
const FALL_DEPTH = 1.0
const FALL_TAIL = 0.3
/** A fall only counts at the end of a phrase: the next note must be this far off. */
const PHRASE_GAP = 0.2
/** Bigger jumps than this are the pitch detector slipping, not the singer. */
const GLITCH = 2.6

interface Sample {
  time: number
  offset: number
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]

/**
 * Spots scoops, turns and falls from the singer's pitch, one frame at a time.
 * (Vibrato and long tones are measured elsewhere; see analysis.ts.)
 *
 * Everything is judged relative to the note being sung, in semitones, with
 * octaves ignored: 0 is on the note, negative is below it.
 */
export class TechniqueSpotter {
  private note = -1
  private samples: Sample[] = []
  private scoopChecked = false
  private fallChecked = false
  private lastTurn = -Infinity

  constructor(private readonly notes: Note[]) {}

  /**
   * @param noteIndex the note sounding now, or -1
   * @param wobbling  true while vibrato is being heard (a vibrato is not a string of turns)
   */
  push(time: number, sungMidi: number | null, noteIndex: number, wobbling: boolean): Technique[] {
    const found: Technique[] = []

    if (noteIndex >= 0 && noteIndex !== this.note) {
      if (this.note >= 0 && this.fall(time)) found.push('fall')
      this.note = noteIndex
      this.samples = []
      this.scoopChecked = false
      this.fallChecked = false
    }
    if (this.note < 0) return found

    const note = this.notes[this.note]
    const noteEnd = note.t + note.d
    // Keep listening for a moment after the note ends: that is where a fall lives.
    const listening = noteIndex === this.note || (noteIndex < 0 && time < noteEnd + FALL_TAIL)

    if (sungMidi == null || !listening) {
      if (this.fall(time)) found.push('fall')
      return found
    }

    const offset = semitonesOff(sungMidi, note.p)
    const previous = this.samples[this.samples.length - 1]
    if (previous && Math.abs(offset - previous.offset) > GLITCH) return found
    this.samples.push({ time, offset })

    if (!this.scoopChecked && this.scoop(time)) found.push('scoop')
    if (!wobbling && noteIndex === this.note && this.turn(time)) found.push('turn')
    return found
  }

  private scoop(time: number): boolean {
    const first = this.samples[0]
    const elapsed = time - first.time
    if (elapsed > SCOOP_SECONDS) {
      this.scoopChecked = true
      return false
    }
    const opening = this.samples.filter((s) => s.time - first.time <= 0.08)
    const start = Math.min(...opening.map((s) => s.offset))
    if (start > SCOOP_START) {
      if (elapsed > 0.08) this.scoopChecked = true // began on the note: nothing to scoop
      return false
    }
    const latest = this.samples[this.samples.length - 1].offset
    if (elapsed < 0.1 || latest < SCOOP_ARRIVED) return false
    this.scoopChecked = true
    return true
  }

  private turn(time: number): boolean {
    if (time - this.lastTurn < TURN_COOLDOWN) return false
    const recent = this.samples.filter((s) => time - s.time <= TURN_WINDOW)
    if (recent.length < 8 || time - recent[0].time < TURN_WINDOW * 0.8) return false
    const before = recent.filter((s) => time - s.time >= TURN_WINDOW * 0.7).map((s) => s.offset)
    const after = recent.filter((s) => time - s.time <= TURN_WINDOW * 0.2).map((s) => s.offset)
    const middle = recent.filter((s) => time - s.time > TURN_WINDOW * 0.2 && time - s.time < TURN_WINDOW * 0.7).map((s) => s.offset)
    if (!before.length || !after.length || middle.length < 3) return false
    const from = median(before)
    const to = median(after)
    if (Math.abs(from - to) > 0.25) return false // it went somewhere and stayed: a slide, not a turn
    const peak = Math.max(...middle) - (from + to) / 2
    if (peak < TURN_DEPTH || peak > GLITCH) return false
    this.lastTurn = time
    return true
  }

  /** Called when the voice stops or the next note begins. */
  private fall(time: number): boolean {
    if (this.fallChecked || this.samples.length < 10) return false
    const note = this.notes[this.note]
    const noteEnd = note.t + note.d
    const next = this.notes[this.note + 1]
    const last = this.samples[this.samples.length - 1]
    // Only judge once the voice has really finished with this note.
    if (time < noteEnd - 0.05 && time - last.time < 0.05) return false
    this.fallChecked = true
    if (next && next.t - noteEnd < PHRASE_GAP) return false // moving on to the next note isn't a fall

    const tail = this.samples.filter((s) => last.time - s.time <= FALL_TAIL)
    const body = this.samples.filter((s) => last.time - s.time > FALL_TAIL)
    if (body.length < 6 || tail.length < 4) return false
    const held = median(body.map((s) => s.offset))
    const earlier = tail[Math.max(tail.length - 8, 0)].offset
    return Math.abs(held) <= 0.6 && last.offset <= held - FALL_DEPTH && last.offset <= earlier - 0.4
  }
}
