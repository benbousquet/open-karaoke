import type { LyricLine, Note } from './types'

/**
 * Notes that are not the singer.
 *
 * Removing the vocals from a recording is not clean: in an instrumental
 * stretch a bass line or a bell can be left in the "vocal" track, and the
 * pitch tracker dutifully maps it. Those notes end up on the pitch panel with
 * no lyric under them, at a pitch nobody was singing, and count against the
 * score when they go unsung.
 *
 * A note is dropped only if both things are true: it lies outside every lyric
 * line, and it is well outside the range sung within the lines. A wordless
 * "ooh" after the last verse is in the singer's range, so it stays.
 */

/** A note this close to a line (seconds) counts as part of it. */
const NEAR_A_LINE = 1
/** How far outside the range sung in the lines a note must be to be someone else (semitones). */
const OUT_OF_RANGE = 8

export function dropStrayNotes(notes: Note[], lines: LyricLine[]): Note[] {
  if (lines.length === 0) return notes
  const inLine = (note: Note) => lines.some((line) => note.t + note.d >= line.start - NEAR_A_LINE && note.t <= line.end + NEAR_A_LINE)
  const sung = notes.filter(inLine)
  // Too little to know the singer's range by: leave everything alone.
  if (sung.length < 8) return notes
  const low = Math.min(...sung.map((note) => note.p))
  const high = Math.max(...sung.map((note) => note.p))
  return notes.filter((note) => inLine(note) || (note.p >= low - OUT_OF_RANGE && note.p <= high + OUT_OF_RANGE))
}
