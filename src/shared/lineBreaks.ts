import type { LyricLine, LyricWord, RubySpan } from './types'

/**
 * Cutting long lyric lines into ones that fit the screen.
 *
 * Lyrics from a database arrive as the lines a person wrote. Lyrics the app
 * had to write down itself arrive as whatever stretch of singing was heard in
 * one go, which can be a whole verse. The screen shows one line per row and
 * shrinks a line until it fits, so a verse becomes a strip of tiny text.
 * Here such a line is cut into several, each sung in turn like any other.
 */

/**
 * The widest line left alone, counted in full-width characters (a kanji or
 * kana is 1, a Latin letter about half). Around 18 fit a row at full size,
 * so a line this wide is drawn at three quarters of it.
 */
export const MAX_LINE_WIDTH = 24

/** A pause this long between two words is as good a place to cut as any. */
const BREATH_SECONDS = 0.5
/** No piece is shorter than this share of the line it was cut from, nor than MIN_PIECE_WIDTH. */
const MIN_PIECE_SHARE = 0.25
const MIN_PIECE_WIDTH = 4

const WIDE = /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/u
const HIRAGANA = /[\u3041-\u309f]/u
const KANJI_OR_KATAKANA = /[\u30a0-\u30ff\u3400-\u9fff]/u
const PAUSE_MARK = /[\s,.;:!?、。，．！？…]$/u
/** Characters a line never starts with: small kana, the long-vowel mark, closing marks. */
const NEVER_FIRST = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮー、。，．！？）」』】〕…,.;:!?)\]]/u
const NEVER_LAST = /[（「『【〔(\[]$/u

/** How much of a row a piece of text takes, in full-width characters. */
export function textWidth(text: string): number {
  let width = 0
  for (const char of text.trim()) width += WIDE.test(char) ? 1 : 0.55
  return width
}

const lengthOf = (text: string) => Array.from(text).length

/** How good a place the gap after word `index` is to cut `line`, or null if it must not be cut there. */
function cutScore(line: LyricLine, index: number, widths: number[], total: number): number | null {
  const before = widths.slice(0, index + 1).reduce((sum, width) => sum + width, 0)
  const least = Math.max(MIN_PIECE_WIDTH, total * MIN_PIECE_SHARE)
  if (before < least || total - before < least) return null

  const word = line.words[index]
  const next = line.words[index + 1]
  const head = next.text.trimStart()
  if (NEVER_FIRST.test(head) || NEVER_LAST.test(word.text.trimEnd())) return null

  // Furigana sits over a run of characters: never cut through one.
  const offset = line.words.slice(0, index + 1).reduce((sum, each) => sum + lengthOf(each.text), 0)
  if (line.ruby?.some((span) => span.s < offset && span.e > offset)) return null

  // Halves of the same size are best; a breath or a written pause is worth leaving the middle for.
  let score = 1 - Math.abs(before - total / 2) / (total / 2)
  score += Math.min(Math.max(next.t - (word.t + word.d), 0) / BREATH_SECONDS, 1)
  if (PAUSE_MARK.test(word.text) || /^\s/u.test(next.text)) score += 0.5
  // Japanese phrases end in hiragana and begin with kanji or katakana.
  const last = Array.from(word.text.trimEnd()).at(-1) ?? ''
  const first = Array.from(head)[0] ?? ''
  if (HIRAGANA.test(last) && KANJI_OR_KATAKANA.test(first)) score += 0.4
  else if (HIRAGANA.test(first) && (HIRAGANA.test(last) || KANJI_OR_KATAKANA.test(last))) score -= 0.4
  return score
}

/** The words `from`..`to` of `line` as a line of their own, with its furigana counted from its own start. */
export function sliceLine(line: LyricLine, from: number, to: number): LyricLine {
  const words: LyricWord[] = line.words.slice(from, to).map((word) => ({ ...word }))
  const skipped = line.words.slice(0, from).reduce((sum, word) => sum + lengthOf(word.text), 0)
  // A space that separated two words would now open or close a line.
  const opening = words[0].text
  words[0].text = opening.trimStart()
  const trimmed = lengthOf(opening) - lengthOf(words[0].text)
  words[words.length - 1].text = words[words.length - 1].text.trimEnd()

  const length = words.reduce((sum, word) => sum + lengthOf(word.text), 0)
  const ruby: RubySpan[] = (line.ruby ?? [])
    .map((span) => ({ ...span, s: span.s - skipped - trimmed, e: span.e - skipped - trimmed }))
    .filter((span) => span.s >= 0 && span.e <= length)

  const lastWord = words[words.length - 1]
  return {
    start: from === 0 ? line.start : words[0].t,
    end: to === line.words.length ? line.end : lastWord.t + lastWord.d,
    words,
    ...(line.ruby ? { ruby } : {}),
  }
}

/** One line as one or more that each fit a row. */
function breakLine(line: LyricLine): LyricLine[] {
  const widths = line.words.map((word) => textWidth(word.text) + (/\s$/u.test(word.text) ? 0.55 : 0))
  const total = textWidth(line.words.map((word) => word.text).join(''))
  if (total <= MAX_LINE_WIDTH) return [line]

  let best = -1
  let bestScore = -Infinity
  for (let index = 0; index < line.words.length - 1; index++) {
    const score = cutScore(line, index, widths, total)
    if (score != null && score > bestScore) {
      best = index
      bestScore = score
    }
  }
  // One enormous word, or nowhere it may be cut: it stays whole and is shrunk as before.
  if (best < 0) return [line]
  return [...breakLine(sliceLine(line, 0, best + 1)), ...breakLine(sliceLine(line, best + 1, line.words.length))]
}

/** Every line too long for a row cut into shorter ones; the rest are returned as they are. */
export function breakLongLines(lines: LyricLine[]): LyricLine[] {
  return lines.flatMap(breakLine)
}
