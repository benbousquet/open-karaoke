import { describe, expect, it } from 'vitest'
import { layoutGalaxy, STAR_GAP, type GalaxySong } from './galaxy'

/** A made-up library: `counts` songs for each artist, artists dealt out among the genres. */
function library(counts: number[], genres: (string | null)[] = ['Folk', 'Electronic', 'Jazz']): GalaxySong[] {
  return counts.flatMap((count, artist) =>
    Array.from({ length: count }, (_unused, index) => ({ id: `s${artist}-${index}`, artist: `Artist ${artist}`, genre: genres[artist % genres.length], plays: index })),
  )
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

describe('layoutGalaxy', () => {
  it('is empty for an empty library', () => {
    const galaxy = layoutGalaxy([])
    expect(galaxy.stars).toEqual([])
    expect(galaxy.links).toEqual([])
  })

  it('gives every song one star', () => {
    const songs = library([5, 3, 1, 8, 2])
    const galaxy = layoutGalaxy(songs)
    expect(galaxy.stars.map((star) => star.id).sort()).toEqual(songs.map((song) => song.id).sort())
  })

  it('draws the same sky whatever order the songs arrive in', () => {
    const songs = library([5, 3, 1, 8, 2])
    expect(layoutGalaxy([...songs].reverse())).toEqual(layoutGalaxy(songs))
  })

  it('joins songs into trees, never a web', () => {
    const songs = library([5, 3, 1, 8, 2, 4, 4, 1, 1])
    const galaxy = layoutGalaxy(songs)
    // One fewer join than stars in each constellation, one fewer than constellations in each genre.
    expect(galaxy.links.filter((link) => link.kind === 'artist').length).toBe(songs.length - galaxy.groups.length)
    expect(galaxy.links.filter((link) => link.kind === 'genre').length).toBe(galaxy.groups.length - galaxy.regions.length)
    expect(galaxy.links.length).toBe(songs.length - galaxy.regions.length)
    // Artist lines stay inside a constellation; genre lines join two different ones in the same region.
    for (const link of galaxy.links) {
      const [a, b] = [galaxy.stars[link.a], galaxy.stars[link.b]]
      expect(a.region).toBe(b.region)
      expect(a.group === b.group).toBe(link.kind === 'artist')
    }
  })

  it('keeps stars apart enough to point at, even in a big constellation', () => {
    const galaxy = layoutGalaxy(library([40, 25, 12, 1, 1, 1]))
    for (let a = 0; a < galaxy.stars.length; a++) {
      for (let b = a + 1; b < galaxy.stars.length; b++) expect(distance(galaxy.stars[a], galaxy.stars[b])).toBeGreaterThanOrEqual(STAR_GAP)
    }
  })

  it('gives each genre a region of its own, with its stars inside', () => {
    const galaxy = layoutGalaxy(library([6, 5, 4, 3, 2, 1, 1]))
    expect(galaxy.regions.map((region) => region.genre).sort()).toEqual(['Electronic', 'Folk', 'Jazz'])
    for (let a = 0; a < galaxy.regions.length; a++) {
      for (let b = a + 1; b < galaxy.regions.length; b++) {
        expect(distance(galaxy.regions[a], galaxy.regions[b])).toBeGreaterThan(galaxy.regions[a].r + galaxy.regions[b].r)
      }
    }
    for (const star of galaxy.stars) expect(distance(star, galaxy.regions[star.region])).toBeLessThan(galaxy.regions[star.region].r)
    // The regions gather round a core, and the box holds all of them.
    expect(galaxy.core).toBeGreaterThan(0)
    for (const region of galaxy.regions) {
      expect(distance(region, { x: 0, y: 0 })).toBeGreaterThan(region.r + galaxy.core)
      expect(Math.abs(region.x) + region.r).toBeLessThanOrEqual(galaxy.reach.x)
      expect(Math.abs(region.y) + region.r).toBeLessThanOrEqual(galaxy.reach.y)
    }
  })

  it('puts songs of unknown genre together, last, and a lone region in the middle', () => {
    const galaxy = layoutGalaxy(library([2, 2, 2], [null, 'Folk', null]))
    expect(galaxy.regions.map((region) => region.genre)).toEqual(['Folk', null])
    const alone = layoutGalaxy(library([3, 2], [null]))
    expect(alone.regions.length).toBe(1)
    expect(alone.core).toBe(0)
    expect(alone.regions[0].x).toBe(0)
    expect(alone.regions[0].y).toBe(0)
  })

  it('treats two spellings of an artist as one, and songs with no artist as strangers', () => {
    const galaxy = layoutGalaxy([
      { id: 'a', artist: 'The Tidewater Band', genre: 'Folk', plays: 0 },
      { id: 'b', artist: 'the tidewater band (Official)', genre: 'Folk', plays: 0 },
      { id: 'c', artist: '', genre: 'Folk', plays: 0 },
      { id: 'd', artist: '', genre: 'Folk', plays: 0 },
    ])
    expect(galaxy.groups.length).toBe(3)
    expect(galaxy.groups.map((group) => group.stars.length).sort()).toEqual([1, 1, 2])
  })

  it('reaches across genres for an artist who sings in two', () => {
    const galaxy = layoutGalaxy([
      { id: 'a', artist: 'Lanternfish', genre: 'Folk', plays: 0 },
      { id: 'b', artist: 'Lanternfish', genre: 'Holiday', plays: 0 },
    ])
    expect(galaxy.regions.length).toBe(2)
    expect(galaxy.links).toEqual([{ a: 0, b: 1, kind: 'artist' }])
  })

  it('spreads wide for a wide page and tall for a tall one', () => {
    const songs = library([6, 5, 4, 3, 2, 1, 1, 3, 2], ['Folk', 'Electronic', 'Jazz', 'Blues', 'Choral'])
    const shape = (stretch: number) => {
      const { box } = layoutGalaxy(songs, stretch)
      return (box.right - box.left) / (box.bottom - box.top)
    }
    expect(shape(1.8)).toBeGreaterThan(shape(1))
    expect(shape(1)).toBeGreaterThan(shape(0.6))
  })

  it('makes a well-sung song a bigger star, up to twice the size', () => {
    const galaxy = layoutGalaxy([
      { id: 'a', artist: 'Lanternfish', genre: 'Folk', plays: 0 },
      { id: 'b', artist: 'Lanternfish', genre: 'Folk', plays: 3 },
      { id: 'c', artist: 'Lanternfish', genre: 'Folk', plays: 500 },
    ])
    const size = (id: string) => galaxy.stars.find((star) => star.id === id)!.size
    expect(size('a')).toBe(1)
    expect(size('b')).toBeGreaterThan(1)
    expect(size('c')).toBe(2)
  })
})
