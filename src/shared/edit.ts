/**
 * Changes someone can make to a song by hand, after it has been made.
 *
 * Every function here takes a song's editable parts and returns new ones,
 * leaving what it was given untouched: that is what makes undo a matter of
 * keeping the previous value.
 */
import { sliceLine } from './lineBreaks'
import { parseReadings } from './readings'
import type { LyricLine, LyricWord, Note } from './types'

/** The parts of a song the editor changes. */
export interface SongEdit {
  lines: LyricLine[]
  notes: Note[]
  /** The part of the recording that is the song, or null for all of it. */
  span: { start: number; end: number } | null
}

/** No line or note is shorter than this, however it is dragged. */
export const SHORTEST_SECONDS = 0.1

const lengthOf = (text: string) => Array.from(text).length
const byStart = <T extends { start: number }>(a: T, b: T) => a.start - b.start
const round = (seconds: number) => Math.round(seconds * 1000) / 1000

/** A line moved and stretched to run from `start` to `end`, its words keeping their places within it. */
export function retimeLine(line: LyricLine, start: number, end: number): LyricLine {
  end = Math.max(end, start + SHORTEST_SECONDS)
  const scale = (end - start) / Math.max(line.end - line.start, 1e-6)
  const words = line.words.map((word) => ({ ...word, t: round(start + (word.t - line.start) * scale), d: round(Math.max(word.d * scale, 0.02)) }))
  return { ...line, start: round(start), end: round(end), words }
}

/** Text shared out over a stretch of time as words: by spaces, or a character at a time where there are none. */
export function spreadWords(text: string, start: number, end: number): LyricWord[] {
  const tidy = text.trim().replace(/\s+/g, ' ')
  if (!tidy) return []
  const spaced = tidy.includes(' ')
  const pieces = spaced ? tidy.split(' ').map((word, index, all) => (index < all.length - 1 ? `${word} ` : word)) : Array.from(tidy)
  const total = pieces.reduce((sum, piece) => sum + Math.max(lengthOf(piece.trim()), 1), 0)
  let at = start
  return pieces.map((piece) => {
    const d = ((end - start) * Math.max(lengthOf(piece.trim()), 1)) / total
    const word = { t: round(at), d: round(d), text: piece }
    at += d
    return word
  })
}

const withLines = (edit: SongEdit, lines: LyricLine[]): SongEdit => ({ ...edit, lines: [...lines].sort(byStart) })

/** Move the lines at `indices` (or every line, with 'all') later by `by` seconds; earlier if negative. */
export function moveLines(edit: SongEdit, indices: number[] | 'all', by: number): SongEdit {
  const chosen = indices === 'all' ? null : new Set(indices)
  return withLines(
    edit,
    edit.lines.map((line, index) => (chosen && !chosen.has(index) ? line : retimeLine(line, Math.max(line.start + by, 0), Math.max(line.start + by, 0) + (line.end - line.start)))),
  )
}

/** Change where one line starts or ends; the other end stays where it is. */
export function trimLine(edit: SongEdit, index: number, ends: { start?: number; end?: number }): SongEdit {
  const line = edit.lines[index]
  if (!line) return edit
  const start = Math.max(ends.start ?? line.start, 0)
  const end = ends.end ?? line.end
  return withLines(
    edit,
    edit.lines.map((each, at) => (at === index ? retimeLine(each, Math.min(start, end - SHORTEST_SECONDS), Math.max(end, start + SHORTEST_SECONDS)) : each)),
  )
}

/** New words for a line. Its timing word by word, and any furigana, belonged to the old words and are gone. */
export function rewordLine(edit: SongEdit, index: number, text: string): SongEdit {
  const line = edit.lines[index]
  if (!line) return edit
  const words = spreadWords(text, line.start, line.end)
  if (words.length === 0) return deleteLines(edit, [index])
  const { ruby: _gone, ...rest } = line
  return withLines(
    edit,
    edit.lines.map((each, at) => (at === index ? { ...rest, words } : each)),
  )
}

/**
 * A line as typed in the editor: its words, with any readings in brackets (see readings.ts).
 *
 * If only the readings changed, the words keep the timing they had. If the
 * words changed too, they are shared out afresh over the line.
 */
export function writeLine(edit: SongEdit, index: number, annotated: string): SongEdit {
  const line = edit.lines[index]
  if (!line) return edit
  const { text, ruby } = parseReadings(annotated)
  const same = text.trim() === line.words.map((word) => word.text).join('').trim()
  const worded = same ? edit : rewordLine(edit, index, text)
  if (!same && worded.lines.length !== edit.lines.length) return worded // emptied: the line is gone
  const { ruby: _old, ...rest } = worded.lines[index]
  // Readings are counted from the start of the words as they now stand.
  const lead = lengthOf(text) - lengthOf(text.trimStart())
  const spans = ruby.map((span) => ({ ...span, s: span.s - lead, e: span.e - lead })).filter((span) => span.s >= 0)
  return { ...worded, lines: worded.lines.map((each, at) => (at === index ? (spans.length ? { ...rest, ruby: spans } : rest) : each)) }
}

/** Cut a line in two at `time`: the words that start before it, and the rest. Nothing happens if either part would be empty. */
export function splitLine(edit: SongEdit, index: number, time: number): SongEdit {
  const line = edit.lines[index]
  if (!line) return edit
  const cut = line.words.findIndex((word) => word.t >= time)
  if (cut <= 0) return edit
  const first = sliceLine(line, 0, cut)
  const second = sliceLine(line, cut, line.words.length)
  return withLines(edit, [...edit.lines.slice(0, index), first, second, ...edit.lines.slice(index + 1)])
}

/** Join a line to the one after it. */
export function mergeLines(edit: SongEdit, index: number): SongEdit {
  const line = edit.lines[index]
  const next = edit.lines[index + 1]
  if (!line || !next) return edit
  // Words that were at the end and the start of a line now meet: put back the space between them.
  const last = line.words[line.words.length - 1]
  const spaced = /[A-Za-z0-9,.!?’']$/.test(last.text) && /^[A-Za-z0-9]/.test(next.words[0]?.text ?? '')
  const words = [...line.words.slice(0, -1), { ...last, text: spaced ? `${last.text} ` : last.text }, ...next.words]
  const moved = line.words.reduce((sum, word) => sum + lengthOf(word.text), 0) + (spaced ? 1 : 0)
  const ruby = [...(line.ruby ?? []), ...(next.ruby ?? []).map((span) => ({ ...span, s: span.s + moved, e: span.e + moved }))]
  const merged: LyricLine = { start: line.start, end: next.end, words, ...(line.ruby || next.ruby ? { ruby } : {}) }
  return withLines(edit, [...edit.lines.slice(0, index), merged, ...edit.lines.slice(index + 2)])
}

export function deleteLines(edit: SongEdit, indices: number[]): SongEdit {
  const gone = new Set(indices)
  return { ...edit, lines: edit.lines.filter((_line, index) => !gone.has(index)) }
}

/** A new line of `text` from `start` to `end`. */
export function addLine(edit: SongEdit, start: number, end: number, text: string): SongEdit {
  const words = spreadWords(text, start, Math.max(end, start + SHORTEST_SECONDS))
  if (words.length === 0) return edit
  return withLines(edit, [...edit.lines, { start: round(start), end: round(Math.max(end, start + SHORTEST_SECONDS)), words }])
}

/** Which line is at `time`: the one being sung, else the next to come; -1 after the last. */
export function lineAt(lines: LyricLine[], time: number): number {
  return lines.findIndex((line) => line.end > time)
}

// ---------------------------------------------------------------- notes

const withNotes = (edit: SongEdit, notes: Note[]): SongEdit => ({ ...edit, notes: [...notes].sort((a, b) => a.t - b.t) })

export function deleteNotes(edit: SongEdit, indices: number[]): SongEdit {
  const gone = new Set(indices)
  return { ...edit, notes: edit.notes.filter((_note, index) => !gone.has(index)) }
}

/** Move the notes at `indices` in time, in pitch, or both. */
export function moveNotes(edit: SongEdit, indices: number[], by: { seconds?: number; semitones?: number }): SongEdit {
  const chosen = new Set(indices)
  return withNotes(
    edit,
    edit.notes.map((note, index) => (chosen.has(index) ? { ...note, t: round(Math.max(note.t + (by.seconds ?? 0), 0)), p: Math.min(Math.max(note.p + (by.semitones ?? 0), 0), 127) } : note)),
  )
}

/** Make one note longer or shorter, from its end. */
export function resizeNote(edit: SongEdit, index: number, duration: number): SongEdit {
  return { ...edit, notes: edit.notes.map((note, at) => (at === index ? { ...note, d: round(Math.max(duration, SHORTEST_SECONDS)) } : note)) }
}

/** The notes that begin between `from` and `to`, as indices. */
export function notesBetween(notes: Note[], from: number, to: number): number[] {
  return notes.flatMap((note, index) => (note.t >= from && note.t < to ? [index] : []))
}

/** Whether two edits are the same song, for knowing if there is anything to save. */
export function sameEdit(a: SongEdit, b: SongEdit): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
