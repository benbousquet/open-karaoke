import { describe, expect, it } from 'vitest'
import { pickId, readList, rememberMine, rememberPick, type Pick } from './storage'

describe('my picks', () => {
  it('puts the newest first and keeps one copy of each song', () => {
    const picks: Pick[] = [{ songId: 'a', title: 'A' }, { videoId: 'v', title: 'V' }]
    expect(rememberPick(picks, { videoId: 'v', title: 'V again' })).toEqual([{ videoId: 'v', title: 'V again' }, { songId: 'a', title: 'A' }])
  })

  it('lets the oldest go after thirty', () => {
    const picks = Array.from({ length: 30 }, (_, index) => ({ songId: `s${index}`, title: `S${index}` }))
    const next = rememberPick(picks, { songId: 'new', title: 'New' })
    expect(next).toHaveLength(30)
    expect(next[0].songId).toBe('new')
    expect(next.at(-1)?.songId).toBe('s28')
  })

  it('knows a pick by its song or its video', () => {
    expect(pickId({ songId: 'a' })).toBe('a')
    expect(pickId({ videoId: 'v' })).toBe('v')
  })
})

describe('the queue entries this phone added', () => {
  it('keeps the latest fifty, each once', () => {
    const mine = Array.from({ length: 50 }, (_, index) => `q${index}`)
    const next = rememberMine(mine, 'new')
    expect(next).toHaveLength(50)
    expect(next[0]).toBe('q1')
    expect(next.at(-1)).toBe('new')
    expect(rememberMine(['a', 'b'], 'a')).toEqual(['a', 'b'])
  })
})

describe('a stored list', () => {
  it('is read back', () => {
    expect(readList<string>('["a","b"]')).toEqual(['a', 'b'])
  })

  it('is empty when nothing, or nonsense, is stored', () => {
    expect(readList(null)).toEqual([])
    expect(readList('')).toEqual([])
    expect(readList('{oops')).toEqual([])
    expect(readList('{"a":1}')).toEqual([])
  })
})
