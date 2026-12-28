/**
 * Where every song sits in the galaxy.
 *
 * Each song is a star. An artist's songs stand together as a constellation,
 * joined star to star. Constellations of one genre gather in a region of
 * their own, joined to each other by a single fainter thread.
 *
 * Every join is a branch of a tree, never a loop: a library of 200 songs has
 * fewer than 200 lines however it is sorted, so the sky reads as figures and
 * not as a web.
 *
 * Distances are in "steps": one step is about the gap between two neighbouring
 * stars of a constellation. The screen decides how many pixels a step is.
 * The same library always gives the same sky.
 */
import { plainName } from './recommend'

export interface GalaxySong {
  id: string
  artist: string
  genre: string | null
  /** How often it has been sung: well-loved songs are bigger stars. */
  plays: number
}

export interface GalaxyStar {
  id: string
  x: number
  y: number
  /** 1 for a song never sung, up to 2 for a favourite. */
  size: number
  /** Index of its constellation in `groups` and of its genre in `regions`. */
  group: number
  region: number
}

/** One artist's constellation within one genre. */
export interface GalaxyGroup {
  artist: string
  x: number
  y: number
  r: number
  region: number
  stars: number[]
}

/** The part of the sky one genre has to itself. */
export interface GalaxyRegion {
  /** null for songs whose genre is not known. */
  genre: string | null
  x: number
  y: number
  r: number
  groups: number[]
  count: number
}

export interface GalaxyLink {
  /** Indices into `stars`. */
  a: number
  b: number
  /** `artist` joins two songs by one artist; `genre` joins two artists of one genre. */
  kind: 'artist' | 'genre'
}

export interface Galaxy {
  stars: GalaxyStar[]
  groups: GalaxyGroup[]
  regions: GalaxyRegion[]
  links: GalaxyLink[]
  /** Half the width and height of the box, centred on 0,0, that holds every region. */
  reach: { x: number; y: number }
  /** The smallest box that holds every star. */
  box: { left: number; right: number; top: number; bottom: number }
  /** The bright middle the regions gather round: 0 when there is only one region. */
  core: number
}

const TAU = Math.PI * 2
/** No two stars are closer than this, so each can be pointed at. */
export const STAR_GAP = 0.72
/** Open sky left around a constellation, and around a region. */
const GROUP_MARGIN = 0.8
const GROUP_GAP = 0.7
const REGION_MARGIN = 1
const REGION_GAP = 1.2
const CORE_RADIUS = 1.5
/** Regions spread wider than tall by this much unless told the shape of the page: a galaxy seen at a slant. */
const STRETCH = 1.55

/** A repeatable source of numbers from 0 to 1, set off by a piece of text. */
function seeded(text: string): () => number {
  let state = 2166136261
  for (let index = 0; index < text.length; index++) state = Math.imul(state ^ text.charCodeAt(index), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

interface Point {
  x: number
  y: number
}

/**
 * The outline of a constellation of `count` stars: mostly a wandering chain,
 * now and then a branch, the way the old figures are drawn.
 */
function figure(count: number, random: () => number): { points: Point[]; joins: [number, number][]; r: number } {
  const points: Point[] = [{ x: 0, y: 0 }]
  const headings = [random() * TAU]
  const joins: [number, number][] = []
  for (let index = 1; index < count; index++) {
    const branch = index > 2 && random() < 0.28
    const parent = branch ? Math.floor(random() * (index - 1)) : index - 1
    let length = 0.9 + random() * 0.45
    for (let attempt = 0; ; attempt++) {
      const turn = (random() - 0.5) * 2.2 + (branch ? (random() < 0.5 ? -1.3 : 1.3) : 0)
      const heading = headings[parent] + turn
      const x = points[parent].x + Math.cos(heading) * length
      const y = points[parent].y + Math.sin(heading) * length
      if (points.every((point) => Math.hypot(point.x - x, point.y - y) >= STAR_GAP + 0.08)) {
        points.push({ x, y })
        headings.push(heading)
        joins.push([parent, index])
        break
      }
      // Crowded here: reach a little further each time until there is room.
      if (attempt % 6 === 5) length += 0.3
    }
  }
  const centre = { x: points.reduce((sum, point) => sum + point.x, 0) / count, y: points.reduce((sum, point) => sum + point.y, 0) / count }
  for (const point of points) {
    point.x -= centre.x
    point.y -= centre.y
  }
  return { points, joins, r: Math.max(...points.map((point) => Math.hypot(point.x, point.y))) + GROUP_MARGIN }
}

/**
 * Set circles down one at a time, each as near the middle as it fits.
 * @param taken   circles already in place (the galaxy's core)
 * @param stretch how much wider than tall the arrangement grows
 */
function pack(radii: number[], gap: number, stretch: number, turn: number, taken: (Point & { r: number })[] = []): Point[] {
  const placed = [...taken]
  const spots: Point[] = []
  for (const r of radii) {
    let spot: Point | null = null
    for (let distance = 0; !spot; distance += 0.25) {
      const tries = Math.max(1, Math.ceil((TAU * distance * stretch) / 0.3))
      for (let step = 0; step < tries && !spot; step++) {
        const angle = turn + (step / tries) * TAU
        const x = Math.cos(angle) * distance * stretch
        const y = Math.sin(angle) * distance
        if (placed.every((other) => Math.hypot(other.x - x, other.y - y) >= other.r + r + gap)) spot = { x: x + 0, y: y + 0 } // + 0: never "minus zero"
      }
    }
    const found: Point = spot
    placed.push({ ...found, r })
    spots.push(found)
  }
  return spots
}

/** The nearest pair of stars, one from each list. */
function nearest(stars: GalaxyStar[], one: number[], other: number[]): { a: number; b: number; distance: number } {
  let best = { a: one[0], b: other[0], distance: Infinity }
  for (const a of one) {
    for (const b of other) {
      const distance = Math.hypot(stars[a].x - stars[b].x, stars[a].y - stars[b].y)
      if (distance < best.distance) best = { a, b, distance }
    }
  }
  return best
}

/** Join every list to the rest with as little thread as possible: one fewer join than there are lists. */
function thread(stars: GalaxyStar[], lists: number[][]): [number, number][] {
  const joins: [number, number][] = []
  const joined = [0]
  const waiting = lists.map((_list, index) => index).slice(1)
  while (waiting.length > 0) {
    let best = { a: 0, b: 0, distance: Infinity, which: 0 }
    for (const from of joined) {
      for (const to of waiting) {
        const pair = nearest(stars, lists[from], lists[to])
        if (pair.distance < best.distance) best = { ...pair, which: to }
      }
    }
    joins.push([best.a, best.b])
    joined.push(best.which)
    waiting.splice(waiting.indexOf(best.which), 1)
  }
  return joins
}

const byCountThenName = <T extends { count: number; name: string }>(a: T, b: T) => b.count - a.count || a.name.localeCompare(b.name)

/**
 * @param stretch how much wider than tall to spread the regions: the shape of the page they are shown on
 */
export function layoutGalaxy(songs: GalaxySong[], stretch = STRETCH): Galaxy {
  const galaxy: Galaxy = { stars: [], groups: [], regions: [], links: [], reach: { x: 0, y: 0 }, box: { left: 0, right: 0, top: 0, bottom: 0 }, core: 0 }
  if (songs.length === 0) return galaxy

  // ---- sort the songs into genres, and each genre into artists
  const genres = new Map<string, { name: string; genre: string | null; count: number; artists: Map<string, { name: string; artist: string; count: number; songs: GalaxySong[] }> }>()
  for (const song of [...songs].sort((a, b) => a.id.localeCompare(b.id))) {
    const genreKey = song.genre?.trim().toLowerCase() ?? ''
    let genre = genres.get(genreKey)
    if (!genre) genres.set(genreKey, (genre = { name: genreKey, genre: song.genre?.trim() || null, count: 0, artists: new Map() }))
    genre.count++
    // A song with no artist stands alone rather than joining every other such song.
    const artistKey = plainName(song.artist) || song.artist.trim().toLowerCase() || `\uffff${song.id}`
    let artist = genre.artists.get(artistKey)
    if (!artist) genre.artists.set(artistKey, (artist = { name: artistKey, artist: song.artist.trim(), count: 0, songs: [] }))
    artist.count++
    artist.songs.push(song)
  }
  // The biggest genre is set down first, nearest the middle; songs of unknown genre go last, on the rim.
  const sortedGenres = [...genres.values()].sort((a, b) => Number(a.genre === null) - Number(b.genre === null) || byCountThenName(a, b))

  // ---- shape each constellation, and gather a genre's constellations into its region
  const drafts = sortedGenres.map((genre) => {
    const artists = [...genre.artists.values()].sort(byCountThenName)
    const figures = artists.map((artist) => figure(artist.songs.length, seeded(`${genre.name}/${artist.name}`)))
    const spots = pack(
      figures.map((shape) => shape.r),
      GROUP_GAP,
      1,
      seeded(genre.name)() * TAU,
    )
    const r = Math.max(...spots.map((spot, index) => Math.hypot(spot.x, spot.y) + figures[index].r)) + REGION_MARGIN
    return { genre, artists, figures, spots, r }
  })

  // ---- set the regions round the core
  galaxy.core = drafts.length > 1 ? CORE_RADIUS : 0
  const centres = pack(
    drafts.map((draft) => draft.r),
    REGION_GAP,
    stretch,
    -2.4,
    galaxy.core ? [{ x: 0, y: 0, r: galaxy.core }] : [],
  )

  // ---- write out stars, constellations and regions
  const artistGroups = new Map<string, number[]>()
  drafts.forEach((draft, regionIndex) => {
    const region: GalaxyRegion = { genre: draft.genre.genre, x: centres[regionIndex].x, y: centres[regionIndex].y, r: draft.r, groups: [], count: draft.genre.count }
    galaxy.regions.push(region)
    draft.artists.forEach((artist, artistIndex) => {
      const shape = draft.figures[artistIndex]
      const group: GalaxyGroup = { artist: artist.artist, x: region.x + draft.spots[artistIndex].x, y: region.y + draft.spots[artistIndex].y, r: shape.r, region: regionIndex, stars: [] }
      const groupIndex = galaxy.groups.push(group) - 1
      region.groups.push(groupIndex)
      artistGroups.set(artist.name, [...(artistGroups.get(artist.name) ?? []), groupIndex])
      const first = galaxy.stars.length
      artist.songs.forEach((song, songIndex) => {
        group.stars.push(galaxy.stars.length)
        galaxy.stars.push({
          id: song.id,
          x: group.x + shape.points[songIndex].x,
          y: group.y + shape.points[songIndex].y,
          size: 1 + Math.min(1, Math.log2(1 + Math.max(0, song.plays)) / 4),
          group: groupIndex,
          region: regionIndex,
        })
      })
      for (const [a, b] of shape.joins) galaxy.links.push({ a: first + a, b: first + b, kind: 'artist' })
    })
  })

  // ---- an artist with songs in two genres keeps one constellation, reaching across
  for (const groups of artistGroups.values()) {
    if (groups.length < 2) continue
    for (const [a, b] of thread(galaxy.stars, groups.map((index) => galaxy.groups[index].stars))) galaxy.links.push({ a, b, kind: 'artist' })
  }
  // ---- and the artists of one genre hang on a single thread
  for (const region of galaxy.regions) {
    if (region.groups.length < 2) continue
    for (const [a, b] of thread(galaxy.stars, region.groups.map((index) => galaxy.groups[index].stars))) galaxy.links.push({ a, b, kind: 'genre' })
  }

  galaxy.reach = {
    x: Math.max(...galaxy.regions.map((region) => Math.abs(region.x) + region.r)),
    y: Math.max(...galaxy.regions.map((region) => Math.abs(region.y) + region.r)),
  }
  galaxy.box = {
    left: Math.min(...galaxy.stars.map((star) => star.x)),
    right: Math.max(...galaxy.stars.map((star) => star.x)),
    top: Math.min(...galaxy.stars.map((star) => star.y)),
    bottom: Math.max(...galaxy.stars.map((star) => star.y)),
  }
  return galaxy
}
