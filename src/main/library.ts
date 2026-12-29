import { promises as fs } from 'node:fs'
import path from 'node:path'
import StreamZip from 'node-stream-zip'
import type { LibrarySong, Lyrics, Melody, SongManifest } from '@shared/types'

export const SONG_EXTENSION = '.uta'
const KEEP_UNPACKED = 4

interface Entry {
  file: string
  manifest: SongManifest
  hasCover: boolean
}

export interface OpenedSong {
  dir: string
  manifest: SongManifest
  melody: Melody
  lyrics: Lyrics
}

/** A plain filename with no folders in it: the only kind we ever unpack. */
function isFlatName(name: string): boolean {
  return name.length > 0 && path.basename(name) === name && !name.startsWith('.')
}

/**
 * The folder of `.uta` song files.
 *
 * Song files stay packed on disk. Listing reads only each file's small
 * manifest; a song is unpacked into a cache folder when someone sings it.
 */
export class Library {
  private songs = new Map<string, Entry>()

  constructor(
    readonly dir: string,
    private readonly cacheDir: string,
  ) {}

  private get coverDir(): string {
    return path.join(this.cacheDir, 'covers')
  }

  async scan(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true })
    await fs.mkdir(this.coverDir, { recursive: true })
    this.songs.clear()
    const names = await fs.readdir(this.dir)
    await Promise.all(
      names
        .filter((name) => name.endsWith(SONG_EXTENSION))
        .map((name) => this.register(path.join(this.dir, name)).catch(() => undefined)),
    )
  }

  /** Read a song file's manifest and add it to the list. */
  async register(file: string): Promise<SongManifest> {
    const zip = new StreamZip.async({ file })
    try {
      const manifest = JSON.parse((await zip.entryData('manifest.json')).toString('utf8')) as SongManifest
      if (manifest.format !== 'utabako-song' || !/^[\w-]+$/.test(manifest.id)) {
        throw new Error(`${path.basename(file)} is not a song file`)
      }
      let hasCover = false
      const cover = manifest.files.cover
      if (cover && isFlatName(cover)) {
        await zip.extract(cover, this.coverPath(manifest.id))
        hasCover = true
      }
      this.songs.set(manifest.id, { file, manifest, hasCover })
      return manifest
    } finally {
      await zip.close()
    }
  }

  has(id: string): boolean {
    return this.songs.has(id)
  }

  get(id: string): SongManifest | undefined {
    return this.songs.get(id)?.manifest
  }

  fileOf(id: string): string | undefined {
    return this.songs.get(id)?.file
  }

  coverPath(id: string): string {
    return path.join(this.coverDir, `${id}.jpg`)
  }

  list(): LibrarySong[] {
    return [...this.songs.values()]
      .map(({ manifest, hasCover }) => ({
        id: manifest.id,
        title: manifest.title,
        artist: manifest.artist,
        // How long there is to sing: a video's opening that is skipped does not count.
        duration: manifest.span ? manifest.span.end - manifest.span.start : manifest.duration,
        hasVideo: Boolean(manifest.files.video),
        hasCover,
        coverUrl: null,
        genre: null,
        best: null,
        plays: 0,
        lyricsSource: manifest.lyricsSource,
        createdAt: manifest.createdAt,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /** Folder a song is (or would be) unpacked into. */
  unpackedDir(id: string): string {
    return path.join(this.cacheDir, 'songs', id)
  }

  /** Unpack a song for playback and return its data. */
  async open(id: string): Promise<OpenedSong> {
    const entry = this.songs.get(id)
    if (!entry) throw new Error('That song is no longer in the library.')
    const dir = this.unpackedDir(id)
    const marker = path.join(dir, '.unpacked')
    const stamp = String((await fs.stat(entry.file)).mtimeMs)
    const current = await fs.readFile(marker, 'utf8').catch(() => null)

    if (current !== stamp) {
      await fs.rm(dir, { recursive: true, force: true })
      await fs.mkdir(dir, { recursive: true })
      const zip = new StreamZip.async({ file: entry.file })
      try {
        const wanted = ['melody.json', 'lyrics.json', ...Object.values(entry.manifest.files)]
        for (const name of wanted) {
          if (name && isFlatName(name)) await zip.extract(name, path.join(dir, name))
        }
      } finally {
        await zip.close()
      }
      await fs.writeFile(marker, stamp)
    }
    await fs.utimes(dir, new Date(), new Date())
    void this.prune(id)

    const read = async <T>(name: string): Promise<T> => JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as T
    return {
      dir,
      manifest: entry.manifest,
      melody: await read<Melody>('melody.json'),
      lyrics: await read<Lyrics>('lyrics.json'),
    }
  }

  /** Keep only the most recently sung songs unpacked. */
  private async prune(keepId: string): Promise<void> {
    const root = path.join(this.cacheDir, 'songs')
    const names = await fs.readdir(root).catch(() => [] as string[])
    const dated = await Promise.all(
      names.map(async (name) => ({ name, at: (await fs.stat(path.join(root, name))).mtimeMs })),
    )
    const stale = dated
      .filter((d) => d.name !== keepId)
      .sort((a, b) => b.at - a.at)
      .slice(KEEP_UNPACKED - 1)
    await Promise.all(stale.map((d) => fs.rm(path.join(root, d.name), { recursive: true, force: true })))
  }

  /** Forget a song. The caller decides what happens to the file itself. */
  async forget(id: string): Promise<string | undefined> {
    const entry = this.songs.get(id)
    if (!entry) return undefined
    this.songs.delete(id)
    await fs.rm(this.unpackedDir(id), { recursive: true, force: true })
    await fs.rm(this.coverPath(id), { force: true })
    return entry.file
  }
}
