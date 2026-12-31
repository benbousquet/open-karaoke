/**
 * Furigana written out in a line of text, so it can be typed.
 *
 * In the editor a line's words and their readings are one field:
 *
 *     今日(きょう)は海辺(うみべ)へ
 *
 * A reading in brackets belongs to the run of kanji just before it. To put a
 * reading over anything else (a word sung as another word, a name in Latin
 * letters) the base is wrapped in braces: {運命}(さだめ), {LOVE}(あい).
 * Brackets that follow neither are just brackets, as in "(oh oh)".
 * Full-width brackets and braces work the same as plain ones.
 */
import type { LyricLine, RubySpan } from './types'

const KANJI = /[\u3400-\u9fff\uf900-\ufaff々〆ヶ]/u
const OPEN = new Set(['(', '（'])
const CLOSE = new Set([')', '）'])
const BRACE_OPEN = new Set(['{', '｛'])
const BRACE_CLOSE = new Set(['}', '｝'])

/** A line's words with each reading in brackets after what it is read over. */
export function annotate(line: LyricLine): string {
  const chars = Array.from(line.words.map((word) => word.text).join(''))
  const spans = [...(line.ruby ?? [])].filter((span) => span.s >= 0 && span.e > span.s && span.e <= chars.length && span.r).sort((a, b) => a.s - b.s)
  let out = ''
  let at = 0
  for (const span of spans) {
    if (span.s < at) continue // overlapping an earlier reading: left out
    const base = chars.slice(span.s, span.e)
    // Braces are only needed where the brackets alone would be read differently.
    const plain = base.every((char) => KANJI.test(char)) && !(span.s > at && KANJI.test(chars[span.s - 1]))
    out += chars.slice(at, span.s).join('') + (plain ? base.join('') : `{${base.join('')}}`) + `(${span.r})`
    at = span.e
  }
  return out + chars.slice(at).join('')
}

/** The plain text and the readings written into `annotated`. */
export function parseReadings(annotated: string): { text: string; ruby: RubySpan[] } {
  const input = Array.from(annotated)
  const text: string[] = []
  const ruby: RubySpan[] = []
  /** Where a base in braces began, once its closing brace has been seen. */
  let braced: number | null = null
  let brace = -1

  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (BRACE_OPEN.has(char) && brace < 0) {
      // A brace opens a base only if it is closed and a reading follows; otherwise it is text.
      const close = input.findIndex((each, at) => at > i && BRACE_CLOSE.has(each))
      if (close > i + 1 && OPEN.has(input[close + 1] ?? '')) {
        brace = text.length
        continue
      }
    } else if (BRACE_CLOSE.has(char) && brace >= 0) {
      braced = brace
      brace = -1
      continue
    } else if (OPEN.has(char)) {
      const close = input.findIndex((each, at) => at > i && CLOSE.has(each))
      const reading = close > i ? input.slice(i + 1, close).join('').trim() : ''
      // What the reading belongs to: the braced base, or the kanji just before.
      let start = braced
      if (start == null) {
        start = text.length
        while (start > 0 && KANJI.test(text[start - 1]) && !(ruby.length > 0 && ruby[ruby.length - 1].e >= start)) start--
        if (start === text.length) start = null
      }
      braced = null
      if (start != null && reading && close > i) {
        ruby.push({ s: start, e: text.length, r: reading })
        i = close
        continue
      }
    }
    if (!BRACE_CLOSE.has(char) || brace < 0) braced = OPEN.has(char) ? braced : null
    text.push(char)
  }
  return { text: text.join(''), ruby }
}
