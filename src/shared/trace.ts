/**
 * A pitch trace: the line a singer's voice drew through a song, and nothing else.
 *
 * It is what a public score is made of. Not a recording: no sound can be got
 * back out of it. It is the pitch the app measured, one number every fiftieth
 * of a second (or "nothing heard"), against the song's own clock.
 *
 * The app records one while a song is sung (TraceRecorder). To publish a
 * score the trace is sent to the relay, which works the score out again from
 * it with the very code the app scores with (`rescore`, using ScoreKeeper),
 * and shows it to anyone as a replay. `looksSung` turns away a trace that sits
 * exactly on every note, which no voice does.
 */
import { semitonesOff } from './pitch'
import { FULL_RUN_SHARE } from './scoreboard'
import { ScoreKeeper, type ScoreSummary, type ScoringMode } from './scoring'
import type { Note } from './types'

/** Seconds between one reading and the next. */
export const TRACE_STEP = 0.02
/** The longest trace there can be: half an hour. */
export const MAX_TRACE_SLOTS = 90_000
/** A reading of "nothing heard". Anything else is a pitch in hundredths of a semitone (MIDI x 100). */
const SILENT = -1
const HIGHEST = 12_700

export interface Trace {
  v: 1
  /** Which reading comes first, counted in steps from the start of the song: reading `i` is at `(first + i) * TRACE_STEP` seconds. */
  first: number
  /** The readings: 16-bit numbers, low byte first, as base64. */
  p: string
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

/** Writes a trace down while a song is sung. Feed it every frame; it keeps one reading per step. */
export class TraceRecorder {
  private first = 0
  private readings: number[] = []

  /**
   * @param time when this was sung, in the song's own seconds
   * @param midi the pitch heard, or null for none
   */
  push(time: number, midi: number | null): void {
    if (!Number.isFinite(time) || time < 0) return
    const slot = Math.floor(time / TRACE_STEP)
    const value = midi == null || !Number.isFinite(midi) ? SILENT : Math.min(Math.max(Math.round(midi * 100), 0), HIGHEST)
    if (this.readings.length === 0) this.first = slot
    const index = slot - this.first
    if (index < 0 || index >= MAX_TRACE_SLOTS) return
    // A frame or two can be skipped when the computer is busy: the voice is taken to have held.
    // A longer gap is left as silence.
    const gap = index - this.readings.length
    const held = gap > 0 && gap <= 3 ? this.readings[this.readings.length - 1] : SILENT
    while (this.readings.length < index) this.readings.push(held)
    this.readings[index] = value
  }

  /** The song was wound back to `time`: forget what was sung from there on. */
  rewindTo(time: number): void {
    this.readings.length = Math.min(this.readings.length, Math.max(0, Math.floor(time / TRACE_STEP) - this.first))
  }

  /** The trace so far, or null if nothing was written. */
  finish(): Trace | null {
    if (this.readings.length === 0) return null
    const bytes = new Uint8Array(this.readings.length * 2)
    const view = new DataView(bytes.buffer)
    this.readings.forEach((value, index) => view.setInt16(index * 2, value, true))
    return { v: 1, first: this.first, p: toBase64(bytes) }
  }
}

/** A trace from somewhere else, checked; null if anything about it is off. */
export function parseTrace(value: unknown): Trace | null {
  const raw = value as Partial<Trace> | null
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || typeof raw.p !== 'string') return null
  if (typeof raw.first !== 'number' || !Number.isInteger(raw.first) || raw.first < 0 || raw.first > MAX_TRACE_SLOTS * 4) return null
  if (raw.p.length === 0 || raw.p.length > Math.ceil((MAX_TRACE_SLOTS * 2) / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw.p)) return null
  const trace: Trace = { v: 1, first: raw.first, p: raw.p }
  return readings(trace) ? trace : null
}

/** A trace's readings as numbers: -1 for silence, otherwise MIDI x 100. Null if it does not decode to sensible ones. */
export function readings(trace: Trace): Int16Array | null {
  let binary: string
  try {
    binary = atob(trace.p)
  } catch {
    return null
  }
  if (binary.length === 0 || binary.length % 2 !== 0 || binary.length / 2 > MAX_TRACE_SLOTS) return null
  const out = new Int16Array(binary.length / 2)
  for (let index = 0; index < out.length; index++) {
    const value = binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8)
    const signed = value >= 0x8000 ? value - 0x10000 : value
    if (signed < SILENT || signed > HIGHEST) return null
    out[index] = signed
  }
  return out
}

/** The pitch of reading `value`, or null for silence. */
export const pitchOf = (value: number): number | null => (value < 0 ? null : value / 100)
/** When reading `index` of a trace was sung, in the song's seconds (the middle of its step). */
export const timeOf = (trace: Trace, index: number): number => (trace.first + index + 0.5) * TRACE_STEP
/** How many seconds of singing a trace with `count` readings covers. */
export const secondsOf = (count: number): number => count * TRACE_STEP

/** The song's notes as they were sung: moved to the singer's key. */
export const inKey = (notes: readonly Note[], key: number): Note[] => notes.map((note) => ({ t: note.t, d: note.d, p: note.p + key }))

export interface Rescored {
  summary: ScoreSummary
  /** Whether the trace runs through enough of the song to count as singing it through. */
  full: boolean
}

/**
 * The score a trace earns against a song's notes, worked out the way the app
 * does while the song is sung: each reading is put to the same ScoreKeeper.
 * @param notes the chart's notes, in the key they were sung in (`inKey`)
 */
export function rescore(notes: Note[], mode: ScoringMode, trace: Trace): Rescored | null {
  const sung = readings(trace)
  if (!sung) return null
  const keeper = new ScoreKeeper(notes, mode)
  for (let index = 0; index < sung.length; index++) keeper.update(timeOf(trace, index), TRACE_STEP, pitchOf(sung[index]))
  const from = trace.first * TRACE_STEP
  const to = (trace.first + sung.length) * TRACE_STEP
  const summary = keeper.summary(to)
  // Sung through means the trace itself runs across the notes: from before they start to after
  // they end. A trace that says it begins near the end of the song covers only the notes after
  // that point, however many came before it.
  let covered = 0
  for (const note of notes) if (note.t >= from && note.t + note.d <= to) covered++
  return { summary, full: notes.length > 0 && covered >= notes.length * FULL_RUN_SHARE }
}

export type NotSung = 'hardly any singing' | 'sits exactly on the notes' | 'does not waver'

/** Fewer readings of actual singing than this (four seconds) is not a performance. */
const FEWEST_SUNG = 200
/** Within this many hundredths of a semitone is "exactly on the note"… */
const EXACT = 3
/** …and a voice is not there for more than this share of the time. */
const MOST_EXACT = 0.6
/** How far a voice strays from the notes varies by at least this much (hundredths of a semitone, as a standard deviation). */
const LEAST_WAVER = 4

/**
 * Whether a trace looks like a person singing, as far as can cheaply be told:
 * a voice wobbles and drifts, it does not sit exactly on every note, nor hold
 * the same distance from each one. Returns what is wrong, or null.
 *
 * This is for a board that is for fun. It turns away the lazy fake (the
 * chart's own notes sent back as a "performance"), not a determined one; the
 * replay, which anyone can look at, is the rest of the answer.
 */
export function looksSung(notes: Note[], trace: Trace): NotSung | null {
  const sung = readings(trace)
  if (!sung) return 'hardly any singing'
  const keeper = new ScoreKeeper(notes)
  let count = 0
  let exact = 0
  let sum = 0
  let squares = 0
  for (let index = 0; index < sung.length; index++) {
    const pitch = pitchOf(sung[index])
    if (pitch == null) continue
    const note = keeper.noteAt(timeOf(trace, index))
    if (note < 0) continue
    const off = semitonesOff(pitch, notes[note].p) * 100
    count++
    if (Math.abs(off) <= EXACT) exact++
    sum += off
    squares += off * off
  }
  if (count < FEWEST_SUNG) return 'hardly any singing'
  if (exact / count > MOST_EXACT) return 'sits exactly on the notes'
  const mean = sum / count
  if (Math.sqrt(Math.max(squares / count - mean * mean, 0)) < LEAST_WAVER) return 'does not waver'
  return null
}
