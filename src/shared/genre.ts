/**
 * Working out a song's genre.
 *
 * Nothing in a video says what kind of music it is, so the app asks a public
 * music catalogue (the iTunes Search API: no account, no key). The catalogue
 * answers a search with a list of songs or artists, each with a genre; this
 * file decides which answer to believe. The asking itself is in the main
 * process (`src/main/genres.ts`).
 */
import { plainName } from './recommend'
import { tidyTitle } from './titles'

/** One answer from the catalogue: only the parts used here. */
export interface CatalogueEntry {
  artistName?: string
  trackName?: string
  primaryGenreName?: string
}

const CATALOGUE = 'https://itunes.apple.com/search'

/** The address that asks the catalogue for songs, or for artists, matching `term`. */
export function catalogueAddress(term: string, kind: 'song' | 'musicArtist'): string {
  return `${CATALOGUE}?${new URLSearchParams({ term, entity: kind, media: 'music', limit: kind === 'song' ? '6' : '3' })}`
}

/** What to type into the catalogue to find this song. */
export function songSearch(title: string, artist: string): string {
  return `${artist} ${tidyTitle(title, artist)}`.trim()
}

/** Whether two spellings are the same artist: one name inside the other counts ("Coldplay" and "ColdplayVEVO"). */
export function sameArtist(a: string, b: string): boolean {
  const one = plainName(a).replace(/\s+/g, '')
  const other = plainName(b).replace(/\s+/g, '')
  return one.length > 0 && other.length > 0 && (one.includes(other) || other.includes(one))
}

/** "Music" says nothing, and an empty name is no genre at all. */
function named(entry: CatalogueEntry | undefined): string | null {
  const genre = entry?.primaryGenreName?.trim()
  return genre && genre.toLowerCase() !== 'music' ? genre : null
}

/**
 * The genre to believe from a search for the song, then (if that found
 * nothing by this artist) from a search for the artist.
 *
 * A song by the right artist is the best evidence. Failing that the artist's
 * own genre will do. The catalogue writes some names in another alphabet
 * (宇多田ヒカル is "Hikaru Utada" there), so when no name matches, its first
 * answer for the artist is taken on trust: it is ranked by how well it fits.
 */
export function chooseGenre(artist: string, songs: CatalogueEntry[], artists: CatalogueEntry[]): string | null {
  const bySong = songs.find((entry) => entry.artistName && sameArtist(entry.artistName, artist) && named(entry))
  if (bySong) return named(bySong)
  const byArtist = artists.find((entry) => entry.artistName && sameArtist(entry.artistName, artist) && named(entry))
  return named(byArtist) ?? named(artists[0]) ?? named(songs[0])
}
