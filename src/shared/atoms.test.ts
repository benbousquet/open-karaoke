import { describe, expect, it } from 'vitest'
import { buildAtoms } from './atoms'
import type { LyricLine } from './types'

const word = (text: string, t: number, d: number) => ({ text, t, d })

describe('buildAtoms', () => {
  it('leaves a line without furigana as its words', () => {
    const line: LyricLine = { start: 0, end: 2, words: [word('paper ', 0, 1), word('lanterns', 1, 1)] }
    expect(buildAtoms(line)).toEqual([
      { text: 'paper ', t: 0, d: 1 },
      { text: 'lanterns', t: 1, d: 1 },
    ])
  })

  it('joins one-character words under a shared reading', () => {
    // 今日は timed per character, with きょう over the first two.
    const line: LyricLine = {
      start: 0,
      end: 3,
      words: [word('今', 0, 1), word('日', 1, 1), word('は', 2, 1)],
      ruby: [{ s: 0, e: 2, r: 'きょう' }],
    }
    expect(buildAtoms(line)).toEqual([
      { text: '今日', t: 0, d: 2, ruby: 'きょう' },
      { text: 'は', t: 2, d: 1 },
    ])
  })

  it('splits a longer word around its kanji, sharing out its time', () => {
    // 数える as one 3-second word: かぞ goes over 数, which gets the first second.
    const line: LyricLine = { start: 0, end: 3, words: [word('数える', 0, 3)], ruby: [{ s: 0, e: 1, r: 'かぞ' }] }
    expect(buildAtoms(line)).toEqual([
      { text: '数', t: 0, d: 1, ruby: 'かぞ' },
      { text: 'える', t: 1, d: 2 },
    ])
  })

  it('handles furigana in the middle of a word and ignores broken spans', () => {
    const line: LyricLine = {
      start: 0,
      end: 4,
      words: [word('お祭りの', 0, 4)],
      ruby: [
        { s: 1, e: 2, r: 'まつ' },
        { s: 9, e: 12, r: 'x' }, // past the end of the line
      ],
    }
    expect(buildAtoms(line).map((atom) => [atom.text, atom.ruby])).toEqual([
      ['お', undefined],
      ['祭', 'まつ'],
      ['りの', undefined],
    ])
  })

  it('counts characters outside the basic plane as one', () => {
    const line: LyricLine = { start: 0, end: 2, words: [word('𠮷野', 0, 2)], ruby: [{ s: 0, e: 2, r: 'よしの' }] }
    expect(buildAtoms(line)).toEqual([{ text: '𠮷野', t: 0, d: 2, ruby: 'よしの' }])
  })
})
