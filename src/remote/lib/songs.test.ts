import { describe, expect, it } from 'vitest'
import type { Recommendation } from '@shared/recommend'
import type { SearchResult } from '@shared/types'
import { knownIds, newOffers, rankedByLatestWin, recommendedGroups } from './songs'

const result = (videoId: string): SearchResult => ({ videoId, url: '', title: videoId, channel: '', duration: 200, thumbnail: null })

describe('new songs on offer', () => {
  const known = knownIds([{ id: 'here' }], [{ songId: 'coming' }])

  it('leaves out songs that are here already or on their way', () => {
    expect(newOffers([result('here'), result('new'), result('coming')], known).map((offer) => offer.videoId)).toEqual(['new'])
  })

  it('drops an artist with nothing new left to recommend', () => {
    const rows: Recommendation[] = [
      { artist: 'Yonezu', reason: 'sung', results: [result('here'), result('a')] },
      { artist: 'Aimer', reason: 'library', results: [result('coming')] },
    ]
    const groups = recommendedGroups(rows, known)
    expect(groups).toHaveLength(1)
    expect(groups[0].artist).toBe('Yonezu')
    expect(groups[0].results.map((offer) => offer.videoId)).toEqual(['a'])
    expect(rows[0].results).toHaveLength(2) // what was given is not changed
  })
})

describe('Song Stars', () => {
  it('lists songs with a score, the most recently won first', () => {
    const songs = [
      { id: 'old', best: { at: '2026-12-01T10:00:00Z' } },
      { id: 'none', best: null },
      { id: 'new', best: { at: '2026-12-30T10:00:00Z' } },
    ]
    expect(rankedByLatestWin(songs).map((song) => song.id)).toEqual(['new', 'old'])
  })
})
