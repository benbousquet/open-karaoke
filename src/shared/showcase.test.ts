import { describe, expect, it } from 'vitest'
import { featured, pages, stepRound, topScores } from './showcase'
import type { LibrarySong } from './types'

const song = (id: string, createdAt: string, score?: number): LibrarySong => ({
  id,
  title: id,
  artist: 'Someone',
  duration: 200,
  hasVideo: true,
  hasCover: false,
  coverUrl: null,
  lyricsSource: 'lookup',
  createdAt,
  genre: null,
  best: score == null ? null : { singer: 'Ann', score, at: createdAt, key: 0 },
  plays: score == null ? 0 : 1,
})

describe('the Home screen’s showcase', () => {
  const library = [song('a', '2026-01-01', 80), song('b', '2026-03-01'), song('c', '2026-02-01', 92.5)]

  it('features the newest songs first, up to a limit', () => {
    expect(featured(library).map((each) => each.id)).toEqual(['b', 'c', 'a'])
    expect(featured(library, 2).map((each) => each.id)).toEqual(['b', 'c'])
  })
  it('ranks the songs that have a top score, highest first', () => {
    expect(topScores(library).map((top) => [top.place, top.song.id])).toEqual([
      [1, 'c'],
      [2, 'a'],
    ])
    expect(topScores([song('x', '2026-01-01')])).toEqual([])
  })
  it('cuts a list into pages', () => {
    expect(pages([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(pages([], 3)).toEqual([])
  })
  it('steps round a list in either direction', () => {
    expect(stepRound(2, 1, 3)).toBe(0)
    expect(stepRound(0, -1, 3)).toBe(2)
    expect(stepRound(5, 1, 0)).toBe(0)
  })
})
