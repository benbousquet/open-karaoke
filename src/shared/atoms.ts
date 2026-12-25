import type { LyricLine } from './types'

/**
 * One piece of a lyric line as it is drawn and coloured: a word, or a run of
 * kanji together with the furigana printed above it.
 */
export interface Atom {
  text: string
  /** Start and duration in seconds. */
  t: number
  d: number
  ruby?: string
}

/**
 * Cut a line into the pieces the screen colours in one at a time.
 *
 * Timing comes per word, but furigana belongs to runs of kanji, and the two
 * don't line up: 今日 may arrive as two one-character "words", or buried
 * inside the single word 今日は. So each character is first given its own
 * slice of its word's time, and the line is then re-cut wherever a word or a
 * furigana span begins or ends.
 *
 * Positions count whole characters (code points), matching the Python side.
 */
export function buildAtoms(line: LyricLine): Atom[] {
  const chars: { char: string; start: number; end: number; lastOfWord: boolean }[] = []
  for (const word of line.words) {
    const letters = Array.from(word.text)
    letters.forEach((char, index) => {
      chars.push({
        char,
        start: word.t + (word.d * index) / letters.length,
        end: word.t + (word.d * (index + 1)) / letters.length,
        lastOfWord: index === letters.length - 1,
      })
    })
  }

  const spans = (line.ruby ?? [])
    .filter((span) => span.s >= 0 && span.e > span.s && span.e <= chars.length && span.r)
    .sort((a, b) => a.s - b.s)

  const atoms: Atom[] = []
  const push = (from: number, to: number, ruby?: string) => {
    const text = chars.slice(from, to).map((c) => c.char).join('')
    atoms.push({ text, t: chars[from].start, d: chars[to - 1].end - chars[from].start, ...(ruby ? { ruby } : {}) })
  }

  let position = 0
  let next = 0
  while (position < chars.length) {
    while (next < spans.length && spans[next].s < position) next++ // skip overlapping spans
    const span = spans[next]
    if (span && span.s === position) {
      push(span.s, span.e, span.r)
      position = span.e
      continue
    }
    // Plain text: up to the end of this word, or the next furigana span.
    let end = position
    while (end < chars.length && !chars[end].lastOfWord && (!span || end + 1 < span.s)) end++
    end = Math.min(end + 1, span ? span.s : chars.length)
    push(position, end)
    position = end
  }
  return atoms
}
