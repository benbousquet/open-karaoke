/**
 * Practice: choosing a part of a song, judging one attempt at it, and
 * comparing attempts. Nothing here touches sound or the screen.
 */
import { semitonesOff } from './pitch'
import { NOTE_HIT_SHARE } from './scoring'
import type { Note } from './types'

// ---------------------------------------------------------------- parts

/** The times of a lyric line, and its words when feedback should name them. */
export interface LineTimes {
  start: number
  end: number
  words?: { t: number; d: number; text: string }[]
}

/** A stretch of the song to work on. */
export interface Part {
  start: number
  end: number
  /** The lyric lines it takes in, first and last; -1 when it touches none. */
  firstLine: number
  lastLine: number
  /** Marked by hand, rather than made of whole lines. */
  marked: boolean
}

/** A marked part is at least this long, in seconds. */
export const SHORTEST_PART = 1

/** The part made of lines `first` to `last` (either order; kept within the song's lines). */
export function partOfLines(lines: LineTimes[], first: number, last: number): Part | null {
  if (lines.length === 0) return null
  const clamp = (index: number) => Math.min(Math.max(Math.round(index), 0), lines.length - 1)
  const from = clamp(Math.min(first, last))
  const to = clamp(Math.max(first, last))
  return { start: lines[from].start, end: Math.max(lines[to].end, lines[from].start), firstLine: from, lastLine: to, marked: false }
}

/** A part marked by hand from `a` to `b` (either order), kept inside `bounds` and never shorter than `SHORTEST_PART`. */
export function markedPart(lines: LineTimes[], a: number, b: number, bounds: { start: number; end: number }): Part {
  let start = Math.min(Math.max(Math.min(a, b), bounds.start), bounds.end)
  let end = Math.min(Math.max(Math.max(a, b), bounds.start), bounds.end)
  if (end - start < SHORTEST_PART) {
    end = Math.min(start + SHORTEST_PART, bounds.end)
    start = Math.max(Math.min(start, end - SHORTEST_PART), bounds.start)
  }
  let firstLine = -1
  let lastLine = -1
  lines.forEach((line, index) => {
    if (line.end <= start || line.start >= end) return
    if (firstLine < 0) firstLine = index
    lastLine = index
  })
  return { start, end, firstLine, lastLine, marked: true }
}

/** The line at `time`, or the nearest one to it; -1 for a song with no lines. */
export function lineNear(lines: LineTimes[], time: number): number {
  let best = -1
  let gap = Infinity
  lines.forEach((line, index) => {
    const away = time < line.start ? line.start - time : Math.max(time - line.end, 0)
    if (away < gap) {
      gap = away
      best = index
    }
  })
  return best
}

/**
 * Step to the lines before (`by` < 0) or after. A part of several lines keeps
 * its number of lines; a marked part becomes the line next to it.
 */
export function stepPart(lines: LineTimes[], part: Part, by: number): Part {
  if (lines.length === 0 || by === 0) return part
  if (part.marked) {
    const near = by > 0 ? (part.lastLine >= 0 ? part.lastLine + 1 : lineNear(lines, part.end)) : part.firstLine >= 0 ? part.firstLine - 1 : lineNear(lines, part.start)
    return partOfLines(lines, near, near) ?? part
  }
  const count = part.lastLine - part.firstLine
  const first = Math.min(Math.max(part.firstLine + by, 0), lines.length - 1 - count)
  return partOfLines(lines, first, first + count) ?? part
}

/** Take in one more line at the end (`by` > 0), or let the last one go. A part never has less than one line. */
export function growPart(lines: LineTimes[], part: Part, by: number): Part {
  if (lines.length === 0 || by === 0) return part
  const first = part.firstLine >= 0 ? part.firstLine : lineNear(lines, part.start)
  const last = part.lastLine >= 0 ? part.lastLine : first
  return partOfLines(lines, first, Math.max(last + Math.sign(by), first)) ?? part
}

/** Move one edge of the part by `seconds`, which makes it a marked part. */
export function nudgePart(lines: LineTimes[], part: Part, edge: 'start' | 'end', seconds: number, bounds: { start: number; end: number }): Part {
  if (edge === 'start') return markedPart(lines, Math.min(part.start + seconds, part.end - SHORTEST_PART), part.end, bounds)
  return markedPart(lines, part.start, Math.max(part.end + seconds, part.start + SHORTEST_PART), bounds)
}

/** Two attempts are at the same part when these are equal. */
export const partKey = (part: Part): string => `${part.start.toFixed(2)}-${part.end.toFixed(2)}`

/** A note counts as the part's if it begins in it; the bar is drawn a touch before the word lights. */
const NOTE_LEAD = 0.15

/** The part's notes, as first and last indexes (inclusive); null when it has none. */
export function notesIn(notes: Note[], part: { start: number; end: number }): { first: number; last: number } | null {
  let first = -1
  let last = -1
  notes.forEach((note, index) => {
    if (note.t < part.start - NOTE_LEAD || note.t >= part.end) return
    if (first < 0) first = index
    last = index
  })
  return first < 0 ? null : { first, last }
}

/** How long the music goes on after the part's last note, in real seconds, while a late microphone catches up. */
export const ATTEMPT_TAIL = 0.45

/**
 * When one attempt starts, and when it is over, in song seconds.
 *
 * The music comes in `countIn` real seconds early (less if the song does not
 * go back that far), and runs on a moment past the part's last note.
 */
export function attemptWindow(part: { start: number; end: number }, notes: Note[], countIn: number, tempo: number, bounds: { start: number; end: number }, micDelay = 0): { from: number; until: number } {
  const range = notesIn(notes, part)
  const lastSound = range ? Math.max(part.end, notes[range.last].t + notes[range.last].d) : part.end
  return {
    from: Math.max(part.start - countIn * tempo, bounds.start),
    until: Math.min(lastSound + (ATTEMPT_TAIL + micDelay) * tempo, bounds.end),
  }
}

/** The number to show while counting in: whole real seconds until the part starts; null once it has, or before the count. */
export function countInAt(time: number, partStart: number, tempo: number, countIn: number): number | null {
  const left = (partStart - time) / tempo
  return left > 0 && left <= countIn ? Math.ceil(left) : null
}

// ---------------------------------------------------------------- judging an attempt

/** One reading of the singer's pitch. */
export interface Sample {
  /** When it was sung, in song seconds (the microphone's delay already taken off). */
  at: number
  midi: number
  /** How much song time this reading stands for. */
  dt: number
}

/**
 * What became of a note: sung (`hit`), sung too high or too low, only partly
 * sung (on the note, but not for long enough), or not sung at all.
 */
export type NoteVerdict = 'hit' | 'sharp' | 'flat' | 'partial' | 'missed'

export interface NoteMark {
  /** The note's index in the melody. */
  note: number
  /** The share of it that was earned, 0-1. */
  share: number
  verdict: NoteVerdict
  /** How far from the note the voice sat, in semitones (+ is sharp); null if nothing was heard. */
  offset: number | null
  /** When the voice arrived on the note, in real seconds after its start (negative is early); null if that cannot be told. */
  onset: number | null
  timing: 'early' | 'late' | null
}

/** A word of the part and what became of its notes. */
export interface WordMark {
  text: string
  t: number
  verdict: NoteVerdict
}

export type Grade = 'silent' | 'rough' | 'close' | 'good' | 'great'
export type Lean = 'flat' | 'on' | 'sharp'

/** How one attempt at a part went. */
export interface AttemptReport {
  /** 0-100: how much of the part's notes was sung on pitch. */
  accuracy: number
  hit: number
  total: number
  grade: Grade
  notes: NoteMark[]
  words: WordMark[]
  /** Where the voice sat against the notes over the whole part; null if nothing was heard. */
  pitch: { offset: number; lean: Lean } | null
  /** How early or late the singing was, in real milliseconds (+ is late); null if it cannot be told. */
  timing: { ms: number; lean: 'early' | 'on' | 'late' } | null
}

/** Within this many semitones of the note the voice counts as having arrived on it. */
const ON_NOTE = 1
/** A note with less voice than this share of its length was not sung. */
const HEARD_SHARE = 0.2
/** How far before a note its arrival is looked for, in song seconds. */
const EARLY_REACH = 0.3
/** A note that follows one this close in pitch, with no gap, cannot be told early. */
const SAME_PITCH = 1.5
/** Arriving earlier than this (real seconds) is early; later than `LATE`, late. People land a little behind the beat. */
const EARLY = -0.09
const LATE = 0.15
/** The whole part leans sharp or flat beyond this many semitones on average. */
const LEAN = 0.3
/** The whole part is early or late beyond these, in real milliseconds. */
const EARLY_MS = -70
const LATE_MS = 120

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function gradeOf(accuracy: number, heard: boolean): Grade {
  if (!heard) return 'silent'
  return accuracy >= 90 ? 'great' : accuracy >= 72 ? 'good' : accuracy >= 45 ? 'close' : 'rough'
}

/**
 * Judge one attempt.
 *
 * @param notes   the melody, in the key it was sung in
 * @param range   the part's notes, first and last index
 * @param shares  the share of every note the scorer gave (indexed like `notes`)
 * @param samples what the microphone heard, in order
 * @param tempo   the speed it was sung at, so "late" is said in real time
 * @param lines   the lyric lines, for naming the words
 */
export function judgeAttempt(notes: Note[], range: { first: number; last: number } | null, shares: (index: number) => number, samples: Sample[], tempo = 1, lines: LineTimes[] = []): AttemptReport {
  const marks: NoteMark[] = []
  let earned = 0
  let possible = 0
  let hit = 0
  const offsets: number[] = []
  const onsets: number[] = []
  let cursor = 0

  if (range) {
    for (let index = range.first; index <= range.last; index++) {
      const note = notes[index]
      const end = note.t + note.d
      const share = Math.min(Math.max(shares(index), 0), 1)
      earned += share * note.d
      possible += note.d

      // The readings that belong to this note, and those just before it.
      while (cursor < samples.length && samples[cursor].at < note.t - EARLY_REACH) cursor++
      const previous = notes[index - 1]
      const joined = previous != null && previous.t + previous.d > note.t - EARLY_REACH && Math.abs(semitonesOff(previous.p, note.p)) <= SAME_PITCH
      let voiced = 0
      const off: number[] = []
      let onset: number | null = null
      for (let at = cursor; at < samples.length && samples[at].at < end; at++) {
        const sample = samples[at]
        const away = semitonesOff(sample.midi, note.p)
        const inside = sample.at >= note.t
        if (inside) {
          voiced += sample.dt
          off.push(away)
        }
        // Arrival: the first of two readings in a row on the note. A note that carries on from one at the same pitch cannot be early.
        if (onset == null && Math.abs(away) <= ON_NOTE && (inside || !joined)) {
          const next = samples[at + 1]
          if (!next || next.at >= end || Math.abs(semitonesOff(next.midi, note.p)) <= ON_NOTE) onset = (sample.at - note.t) / tempo
        }
      }

      const heard = voiced >= Math.max(note.d * HEARD_SHARE, 0.03)
      const offset = off.length ? median(off) : null
      let verdict: NoteVerdict
      if (share >= NOTE_HIT_SHARE) verdict = 'hit'
      else if (!heard || offset == null) verdict = 'missed'
      else if (offset > ON_NOTE / 2) verdict = 'sharp'
      else if (offset < -ON_NOTE / 2) verdict = 'flat'
      else verdict = 'partial'
      if (verdict === 'hit') hit++
      if (heard && offset != null) offsets.push(...off)
      // Only a note that was found says anything about timing.
      if (onset != null && verdict !== 'hit' && verdict !== 'partial') onset = null
      if (onset != null) onsets.push(onset)
      marks.push({ note: index, share, verdict, offset: heard ? offset : null, onset, timing: onset == null ? null : onset < EARLY ? 'early' : onset > LATE ? 'late' : null })
    }
  }

  const accuracy = possible > 0 ? (100 * earned) / possible : 0
  const heard = offsets.length > 0
  const average = heard ? offsets.reduce((sum, value) => sum + value, 0) / offsets.length : 0
  const ms = onsets.length >= Math.min(2, marks.length) && onsets.length > 0 ? Math.round(median(onsets) * 1000) : null
  return {
    accuracy,
    hit,
    total: marks.length,
    grade: gradeOf(accuracy, heard),
    notes: marks,
    words: wordMarks(notes, marks, lines),
    pitch: heard ? { offset: average, lean: average > LEAN ? 'sharp' : average < -LEAN ? 'flat' : 'on' } : null,
    timing: ms == null ? null : { ms, lean: ms < EARLY_MS ? 'early' : ms > LATE_MS ? 'late' : 'on' },
  }
}

/** The worst of a word's notes decides the word, unless most of it was sung. */
const ORDER: NoteVerdict[] = ['hit', 'partial', 'sharp', 'flat', 'missed']

/** Each word that has notes in the part, with what became of them. */
function wordMarks(notes: Note[], marks: NoteMark[], lines: LineTimes[]): WordMark[] {
  const words = lines.flatMap((line) => line.words ?? []).filter((word) => word.text.trim() !== '')
  if (words.length === 0) return []
  const found = new Map<number, NoteMark[]>()
  let at = 0
  for (const mark of marks) {
    const time = notes[mark.note].t + NOTE_LEAD
    // A note belongs to the last word that has begun.
    while (at + 1 < words.length && words[at + 1].t <= time) at++
    if (words[at].t > time + 0.5) continue
    found.set(at, [...(found.get(at) ?? []), mark])
  }
  return [...found.entries()].map(([index, own]) => {
    const good = own.filter((mark) => mark.verdict === 'hit').length
    // Mostly sung is sung; otherwise say what went wrong most.
    let verdict: NoteVerdict = 'hit'
    if (good * 2 < own.length) {
      const counts = new Map<NoteVerdict, number>()
      for (const mark of own) if (mark.verdict !== 'hit') counts.set(mark.verdict, (counts.get(mark.verdict) ?? 0) + 1)
      verdict = [...counts.entries()].sort((a, b) => b[1] - a[1] || ORDER.indexOf(b[0]) - ORDER.indexOf(a[0]))[0][0]
    }
    return { text: words[index].text.trim(), t: words[index].t, verdict }
  })
}

// ---------------------------------------------------------------- comparing attempts

/** A change in accuracy smaller than this many points is no change. */
export const STEADY_POINTS = 3

export interface Comparison {
  /** Points of accuracy gained (or lost). */
  points: number
  trend: 'better' | 'same' | 'worse'
  /** Notes that were not sung before and are now, and the other way round. */
  fixed: number
  lost: number
  /** How many milliseconds closer to the beat (negative: further off); null if either attempt has no timing. */
  tighter: number | null
}

/** How `now` went against an earlier attempt at the same part. */
export function compareAttempts(before: AttemptReport, now: AttemptReport): Comparison {
  const points = now.accuracy - before.accuracy
  const was = new Map(before.notes.map((mark) => [mark.note, mark.verdict === 'hit']))
  let fixed = 0
  let lost = 0
  for (const mark of now.notes) {
    const earlier = was.get(mark.note)
    if (earlier == null) continue
    if (!earlier && mark.verdict === 'hit') fixed++
    if (earlier && mark.verdict !== 'hit') lost++
  }
  return {
    points,
    trend: points >= STEADY_POINTS ? 'better' : points <= -STEADY_POINTS ? 'worse' : 'same',
    fixed,
    lost,
    tighter: before.timing && now.timing ? Math.abs(before.timing.ms) - Math.abs(now.timing.ms) : null,
  }
}

export interface Progress {
  /** How many attempts there have been. */
  count: number
  /** The index of the best one (the earliest, if several tie). */
  best: number
  /** Whether the latest is the best so far, out of at least two. */
  latestIsBest: boolean
  /** Points gained from the first attempt to the latest. */
  sinceFirst: number
}

/** The run of attempts at one part, oldest first; null when there are none. */
export function progressOf(reports: { accuracy: number }[]): Progress | null {
  if (reports.length === 0) return null
  let best = 0
  reports.forEach((report, index) => {
    if (report.accuracy > reports[best].accuracy + 1e-9) best = index
  })
  const latest = reports.length - 1
  return { count: reports.length, best, latestIsBest: reports.length > 1 && reports[latest].accuracy >= reports[best].accuracy - 1e-9, sinceFirst: reports[latest].accuracy - reports[0].accuracy }
}
