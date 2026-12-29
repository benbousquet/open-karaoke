import { describe, expect, it } from 'vitest'
import { waitAt } from './gaps'
import type { LyricLine } from './types'

const line = (start: number, end: number): LyricLine => ({ start, end, words: [{ t: start, d: end - start, text: 'la' }] })
const lines = [line(20, 24), line(25, 29), line(60, 64), line(66, 70)]

describe('waitAt', () => {
  it('offers to skip a long intro, landing a few seconds before the first line', () => {
    expect(waitAt(lines, 2)).toEqual({ kind: 'intro', to: 16 })
  })
  it('offers to skip a long interlude between verses', () => {
    expect(waitAt(lines, 31)).toEqual({ kind: 'interlude', to: 56 })
  })
  it('has nothing to offer while a line is being sung, or in a short pause', () => {
    expect(waitAt(lines, 22)).toBeNull()
    expect(waitAt(lines, 24.5)).toBeNull()
    expect(waitAt(lines, 65)).toBeNull()
  })
  it('stops offering once the wait is nearly over', () => {
    expect(waitAt(lines, 53)).not.toBeNull()
    expect(waitAt(lines, 54.5)).toBeNull()
  })
  it('measures the intro from where the song starts, not from the start of the video', () => {
    expect(waitAt(lines, 15, 14)).toBeNull() // only six seconds from 14 to the first line
    expect(waitAt([line(80, 84)], 56, 53)).toEqual({ kind: 'intro', to: 76 })
  })
  it('has nothing after the last line, or with no lyrics', () => {
    expect(waitAt(lines, 90)).toBeNull()
    expect(waitAt([], 5)).toBeNull()
  })
})
