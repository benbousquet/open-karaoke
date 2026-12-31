import { describe, expect, it } from 'vitest'
import { annotate, parseReadings } from './readings'
import type { LyricLine } from './types'

const line = (text: string, ruby?: LyricLine['ruby']): LyricLine => ({ start: 0, end: 4, words: [{ t: 0, d: 4, text }], ...(ruby ? { ruby } : {}) })

describe('parseReadings', () => {
  it('reads a bracket as the reading of the kanji before it', () => {
    expect(parseReadings('今日(きょう)は海辺(うみべ)へ')).toEqual({
      text: '今日は海辺へ',
      ruby: [
        { s: 0, e: 2, r: 'きょう' },
        { s: 3, e: 5, r: 'うみべ' },
      ],
    })
  })
  it('takes a base in braces for a special reading, over kanji or anything else', () => {
    expect(parseReadings('この{運命}(さだめ)と{LOVE}(あい)')).toEqual({
      text: 'この運命とLOVE',
      ruby: [
        { s: 2, e: 4, r: 'さだめ' },
        { s: 5, e: 9, r: 'あい' },
      ],
    })
  })
  it('lets braces split a run of kanji that would otherwise share one reading', () => {
    expect(parseReadings('{東}(ひがし){京}(みやこ)').ruby).toEqual([
      { s: 0, e: 1, r: 'ひがし' },
      { s: 1, e: 2, r: 'みやこ' },
    ])
    expect(parseReadings('東(ひがし)京(きょう)').ruby).toEqual([
      { s: 0, e: 1, r: 'ひがし' },
      { s: 1, e: 2, r: 'きょう' },
    ])
  })
  it('accepts full-width brackets and braces', () => {
    expect(parseReadings('｛本気｝（マジ）だ')).toEqual({ text: '本気だ', ruby: [{ s: 0, e: 2, r: 'マジ' }] })
  })
  it('leaves ordinary brackets and braces alone', () => {
    expect(parseReadings('Look at the stars (oh oh)')).toEqual({ text: 'Look at the stars (oh oh)', ruby: [] })
    expect(parseReadings('きみ(と)ぼく')).toEqual({ text: 'きみ(と)ぼく', ruby: [] })
    expect(parseReadings('a {b} c')).toEqual({ text: 'a {b} c', ruby: [] })
    expect(parseReadings('空(').text).toBe('空(')
  })
})

describe('annotate', () => {
  it('writes readings back the way they are typed', () => {
    const japanese = line('今日は海辺へ', [
      { s: 0, e: 2, r: 'きょう' },
      { s: 3, e: 5, r: 'うみべ' },
    ])
    expect(annotate(japanese)).toBe('今日(きょう)は海辺(うみべ)へ')
    expect(annotate(line('この運命とLOVE', [{ s: 5, e: 9, r: 'あい' }]))).toBe('この運命と{LOVE}(あい)')
    expect(annotate(line('plain words'))).toBe('plain words')
  })
  it('uses braces where a reading covers only part of a run of kanji', () => {
    expect(annotate(line('東京', [{ s: 1, e: 2, r: 'みやこ' }]))).toBe('東{京}(みやこ)')
  })
  it('round-trips: what is written out reads back the same', () => {
    for (const text of ['今日(きょう)は海辺(うみべ)へ', 'この{運命}(さだめ)と{LOVE}(あい)', '{東}(ひがし){京}(みやこ)', '東{京}(みやこ)へ行(い)く']) {
      const parsed = parseReadings(text)
      expect(parseReadings(annotate(line(parsed.text, parsed.ruby)))).toEqual(parsed)
    }
  })
})
