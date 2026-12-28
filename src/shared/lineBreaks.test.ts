import { describe, expect, it } from 'vitest'
import { breakLongLines, MAX_LINE_WIDTH, textWidth } from './lineBreaks'
import type { LyricLine, RubySpan } from './types'

/** A line whose words each last `each` seconds, with an extra silence before the words listed in `breaths`. */
function line(texts: string[], breaths: Record<number, number> = {}, ruby?: RubySpan[]): LyricLine {
  let cursor = 10
  const words = texts.map((text, index) => {
    cursor += breaths[index] ?? 0
    const word = { t: cursor, d: 0.4, text }
    cursor += 0.4
    return word
  })
  return { start: 9.5, end: cursor + 1, words, ...(ruby ? { ruby } : {}) }
}

const textOf = (piece: LyricLine) => piece.words.map((word) => word.text).join('')

describe('textWidth', () => {
  it('counts a kana or kanji as one and a Latin letter as about half', () => {
    expect(textWidth('うたう')).toBe(3)
    expect(textWidth('sing')).toBeCloseTo(2.2)
    expect(textWidth(' sing ')).toBeCloseTo(2.2)
  })
})

describe('breakLongLines', () => {
  it('leaves a line that fits exactly as it is', () => {
    const short = line(['We ', 'walk ', 'down ', 'to ', 'the ', 'water'])
    expect(breakLongLines([short])).toEqual([short])
    expect(breakLongLines([short])[0]).toBe(short)
  })

  it('cuts a long line where the singer takes a breath', () => {
    const texts = ['We ', 'walk ', 'down ', 'to ', 'the ', 'water ', 'and ', 'count ', 'every ', 'lantern ', 'on ', 'the ', 'harbour ', 'wall']
    const long = line(texts, { 5: 0.8 })
    const pieces = breakLongLines([long])
    expect(textOf(pieces[0])).toBe('We walk down to the')
    expect(pieces.every((piece) => textWidth(textOf(piece)) <= MAX_LINE_WIDTH)).toBe(true)
    // Each piece is sung in turn: it starts with its first word, and nothing of the line's time is lost.
    expect(pieces[0].start).toBe(long.start)
    expect(pieces[1].start).toBe(long.words[5].t)
    expect(pieces[0].end).toBeCloseTo(long.words[4].t + 0.4)
    expect(pieces.at(-1)!.end).toBe(long.end)
    expect(pieces.flatMap((piece) => piece.words).length).toBe(texts.length)
  })

  it('falls back on the middle when there is no breath or space to go by', () => {
    const kana = Array.from('あしたのあさはうみまであるいていこうとおもうのですがどうでしょうか')
    const pieces = breakLongLines([line(kana)])
    expect(pieces.length).toBe(2)
    expect(Math.abs(textWidth(textOf(pieces[0])) - textWidth(textOf(pieces[1])))).toBeLessThanOrEqual(4)
  })

  it('keeps cutting until every piece fits', () => {
    const kana = Array.from('あ'.repeat(70))
    const pieces = breakLongLines([line(kana)])
    expect(pieces.length).toBeGreaterThan(2)
    expect(pieces.every((piece) => textWidth(textOf(piece)) <= MAX_LINE_WIDTH)).toBe(true)
    expect(pieces.map(textOf).join('')).toBe('あ'.repeat(70))
  })

  it('never starts a line with a small kana or a closing mark', () => {
    // The middle falls just before the small っ and the 。: neither may open a line.
    const texts = [...Array.from('あかいはなをみにい'), 'っ', 'た', '。', ...Array.from('そらはとてもあおくてひろか'), 'っ', 'た']
    for (const piece of breakLongLines([line(texts)])) expect(textOf(piece)).not.toMatch(/^[っ。]/)
  })

  it('carries furigana over to the piece it belongs to and never cuts through it', () => {
    // 「海辺」 sits right at the middle, with one reading over both characters.
    const texts = [...Array.from('きょうはみんなであの'), '海', '辺', ...Array.from('までゆっくりあるいていこうよ')]
    const whole = line(texts, {}, [{ s: 10, e: 12, r: 'うみべ' }])
    const pieces = breakLongLines([whole])
    expect(pieces.length).toBe(2)
    const [holder] = pieces.filter((piece) => piece.ruby?.length)
    const span = holder.ruby![0]
    expect(Array.from(textOf(holder)).slice(span.s, span.e).join('')).toBe('海辺')
    expect(span.r).toBe('うみべ')
    expect(pieces.filter((piece) => piece.ruby?.length).length).toBe(1)
  })

  it('counts furigana from the new start when a space was dropped', () => {
    // The space belongs to the word after the breath, so it would open the second line.
    const texts = ['The ', 'lanterns ', 'drift ', 'out ', 'past ', 'the ', 'harbour ', 'wall', ' 灯', 'り ', 'and ', 'we ', 'follow ', 'them ', 'home']
    const at = Array.from(texts.slice(0, 8).join('')).length + 1
    const whole = line(texts, { 8: 0.9 }, [{ s: at, e: at + 1, r: 'あか' }])
    expect(Array.from(textOf(whole)).slice(at, at + 1).join('')).toBe('灯')
    const pieces = breakLongLines([whole])
    const holder = pieces.find((piece) => piece.ruby?.length)!
    expect(textOf(holder).startsWith('灯り')).toBe(true)
    expect(holder.ruby).toEqual([{ s: 0, e: 1, r: 'あか' }])
  })

  it('leaves one enormous word whole', () => {
    const giant = line(['Supercalifragilisticexpialidociousandthensomemoreofthesame'])
    expect(breakLongLines([giant])).toEqual([giant])
  })
})
