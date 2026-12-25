import { describe, expect, it } from 'vitest'
import { pickArtists, pickNewSongs, plainName } from './recommend'
import type { SearchResult } from './types'

const video = (videoId: string, title: string, duration: number | null = 240): SearchResult => ({ videoId, url: '', title, channel: '', duration, thumbnail: null })

describe('recommendations', () => {
  it('reads past brackets, punctuation and case in names', () => {
    expect(plainName('Harbour Lanterns (Official Video)')).toBe('harbour lanterns')
    expect(plainName('【MV】港の灯り')).toBe('港の灯り')
    expect(plainName('ＡＢＣ  Band!')).toBe('abc band')
  })

  it('puts artists sung lately first, then artists in the library, each once', () => {
    const history = [
      { songId: 'a', artist: 'Tide Pool', at: '2026-12-25' },
      { songId: 'b', artist: 'tide pool', at: '2026-12-24' },
      { songId: 'c', artist: '', at: '2026-12-23' },
      { songId: 'd', artist: 'Paper Kites Club', at: '2026-12-22' },
    ]
    const library = [
      { artist: 'Old Favourite', createdAt: '2026-01-01' },
      { artist: 'New Arrival', createdAt: '2026-12-01' },
      { artist: 'Tide Pool', createdAt: '2026-06-01' },
    ]
    expect(pickArtists(history, library, 4)).toEqual([
      { artist: 'Tide Pool', reason: 'sung' },
      { artist: 'Paper Kites Club', reason: 'sung' },
      { artist: 'New Arrival', reason: 'library' },
      { artist: 'Old Favourite', reason: 'library' },
    ])
    expect(pickArtists(history, library, 1)).toHaveLength(1)
    expect(pickArtists([], [])).toEqual([])
  })

  it('offers each new song once, and nothing owned, too short, too long or without a singer', () => {
    const results = [
      video('own00000001', 'Tide Pool - Low Water'),
      video('new00000001', 'Tide Pool - Salt Line (Official Video)'),
      video('new00000002', 'Tide Pool - Salt Line [Lyric Video]'),
      video('new00000003', 'Tide Pool - Night Ferry (Karaoke)'),
      video('new00000004', 'Tide Pool - Interview', 3600),
      video('new00000005', 'Tide Pool - Teaser', 30),
      video('new00000006', 'Tide Pool - Harbour Lanterns'),
      video('new00000007', 'Tide Pool - Night Ferry', null),
    ]
    const owned = [
      { id: 'own00000001', title: 'Low Water' },
      { id: 'other000001', title: 'Harbour Lanterns' },
    ]
    expect(pickNewSongs(results, owned, 'Tide Pool').map((result) => result.videoId)).toEqual(['new00000001', 'new00000007'])
    expect(pickNewSongs(results, [], 'Tide Pool', 2)).toHaveLength(2)
  })
})
