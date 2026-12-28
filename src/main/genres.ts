import { promises as fs, readFileSync } from 'node:fs'
import { catalogueAddress, chooseGenre, sameArtist, songSearch, type CatalogueEntry } from '@shared/genre'

/** What is known about one song: its genre (null if the catalogue had none) and when it was asked. */
interface Known {
  genre: string | null
  at: string
}

/** The catalogue allows about twenty questions a minute; this keeps well under it. */
const BETWEEN_QUESTIONS_MS = 3200
/** A song the catalogue did not know is asked about again after this long. */
const ASK_AGAIN_DAYS = 14

export type AskCatalogue = (address: string) => Promise<CatalogueEntry[]>

/** Ask the catalogue over the network. Anything but a proper answer is an error. */
export const askCatalogue: AskCatalogue = async (address) => {
  const response = await fetch(address, { signal: AbortSignal.timeout(12_000) })
  if (!response.ok) throw new Error(`The music catalogue answered ${response.status}`)
  const body = (await response.json()) as { results?: CatalogueEntry[] }
  return body.results ?? []
}

/**
 * Each song's genre, looked up once and kept in a small file.
 *
 * Looking up is slow on purpose (the catalogue limits how often it may be
 * asked), so it happens in the background, one song at a time, and the
 * galaxy fills in as answers arrive.
 */
export class Genres {
  private known: Record<string, Known> = {}
  private busy = false
  private asked = false

  constructor(
    private readonly file: string,
    private readonly ask: AskCatalogue = askCatalogue,
    private readonly pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    try {
      this.known = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Known>
    } catch {
      // first run, or an unreadable file: every song is asked about again
    }
  }

  /** A song's genre; null while it is unknown. */
  of(songId: string): string | null {
    return this.known[songId]?.genre ?? null
  }

  /** One question to the catalogue, never too soon after the last. */
  private async question(address: string): Promise<CatalogueEntry[]> {
    if (this.asked) await this.pause(BETWEEN_QUESTIONS_MS)
    this.asked = true
    return this.ask(address)
  }

  private settled(songId: string, now: number): boolean {
    const known = this.known[songId]
    if (!known) return false
    return known.genre != null || now - Date.parse(known.at) < ASK_AGAIN_DAYS * 86_400_000
  }

  /**
   * Find the genre of every song that has none yet, calling `onFound` after each one.
   * Stops quietly at the first failure (no network, say); the next call carries on.
   */
  async fill(songs: { id: string; title: string; artist: string }[], onFound: () => void): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const now = Date.now()
      for (const song of songs.filter((each) => !this.settled(each.id, now))) {
        const bySong = await this.question(catalogueAddress(songSearch(song.title, song.artist), 'song'))
        // Only when no song there is by this artist is the artist asked about as well.
        const sure = bySong.some((entry) => entry.artistName && sameArtist(entry.artistName, song.artist))
        const byArtist = sure || !song.artist ? [] : await this.question(catalogueAddress(song.artist, 'musicArtist'))
        const genre = chooseGenre(song.artist, bySong, byArtist)
        this.known[song.id] = { genre, at: new Date().toISOString() }
        await fs.writeFile(this.file, JSON.stringify(this.known)).catch(() => undefined)
        if (genre) onFound()
      }
    } catch {
      // offline, or the catalogue is refusing for now: try again next time
    } finally {
      this.busy = false
    }
  }

  /** A song has left the library. */
  forget(songId: string): void {
    if (!(songId in this.known)) return
    delete this.known[songId]
    void fs.writeFile(this.file, JSON.stringify(this.known)).catch(() => undefined)
  }
}
