import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Library } from './library'

/**
 * Write a ZIP archive with its files stored uncompressed, which is how `.uta`
 * song files are made. Written out by hand so a test can put in names a
 * well-behaved tool would refuse, like `../outside.txt`.
 */
async function writeZip(file: string, entries: Record<string, string>): Promise<void> {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = Buffer.from(text, 'utf8')
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4) // version needed
    header.writeUInt16LE(0x0800, 6) // names are UTF-8
    header.writeUInt32LE(zlib.crc32(data), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt32LE(zlib.crc32(data), 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    parts.push(header, nameBytes, data)
    directory.push(central, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const directoryBytes = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  await fs.writeFile(file, Buffer.concat([...parts, directoryBytes, end]))
}

const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

describe('Library', () => {
  let root: string
  let songsDir: string
  let cacheDir: string
  let library: Library

  /** Put a song file in the library folder. `more` adds or replaces files inside it. */
  async function addSong(id: string, manifest: Record<string, unknown> = {}, more: Record<string, string> = {}): Promise<string> {
    const file = path.join(songsDir, `Someone - ${id} [${id}].uta`)
    await writeZip(file, {
      'manifest.json': JSON.stringify({
        format: 'utabako-song', version: 1, id, title: `Song ${id}`, artist: 'Someone', duration: 30,
        source: { kind: 'file', name: 'x.wav' }, createdAt: '2026-01-01T00:00:00+00:00',
        files: { instrumental: 'instrumental.m4a', vocals: 'vocals.m4a' }, lyricsSource: 'transcribed', language: 'en',
        hasFurigana: false, noteCount: 1, lineCount: 1, ...manifest,
      }),
      'melody.json': JSON.stringify({ notes: [{ t: 1, d: 1, p: 60 }], low: 60, high: 60 }),
      'lyrics.json': JSON.stringify({ source: 'transcribed', language: 'en', lines: [] }),
      'instrumental.m4a': 'backing track',
      'vocals.m4a': 'guide vocal',
      ...more,
    })
    return file
  }

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'song-star-library-'))
    songsDir = path.join(root, 'Music', 'Utabako')
    cacheDir = path.join(root, 'cache')
    library = new Library(songsDir, cacheDir)
  })
  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('makes its folder the first time, and starts empty', async () => {
    await library.scan()
    expect(await exists(songsDir)).toBe(true)
    expect(library.list()).toEqual([])
  })

  it('lists the song files in its folder, newest first', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    await addSong('older', { createdAt: '2026-03-01T00:00:00+00:00' })
    await addSong('newer', { createdAt: '2026-06-01T00:00:00+00:00', files: { instrumental: 'instrumental.m4a', video: 'video.mp4' } })
    await library.scan()
    expect(library.list().map((song) => [song.id, song.title, song.hasVideo])).toEqual([
      ['newer', 'Song newer', true],
      ['older', 'Song older', false],
    ])
    expect(library.has('older')).toBe(true)
    expect(library.get('newer')?.artist).toBe('Someone')
  })

  it('passes over files that are not songs, and one bad file does not hide the rest', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    await addSong('good')
    await fs.writeFile(path.join(songsDir, 'notes.txt'), 'not a song')
    await fs.writeFile(path.join(songsDir, 'broken.uta'), 'this is not a zip archive')
    await writeZip(path.join(songsDir, 'other.uta'), { 'manifest.json': JSON.stringify({ format: 'something-else', id: 'other', files: {} }) })
    await library.scan()
    expect(library.list().map((song) => song.id)).toEqual(['good'])
  })

  it('refuses a song whose id could be used as a path', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    const file = await addSong('sneaky', { id: '../../outside' })
    await expect(library.register(file)).rejects.toThrow(/is not a song file/)
    expect(library.list()).toEqual([])
  })

  it('keeps a copy of the cover for the song list', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    await addSong('pic', { files: { instrumental: 'instrumental.m4a', cover: 'cover.jpg' } }, { 'cover.jpg': 'jpeg bytes' })
    await library.scan()
    expect(library.list()[0].hasCover).toBe(true)
    expect(await fs.readFile(library.coverPath('pic'), 'utf8')).toBe('jpeg bytes')
  })

  it('unpacks a song to sing it, and reads its melody and lyrics', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    await addSong('abc')
    await library.scan()
    const opened = await library.open('abc')
    expect(opened.dir).toBe(library.unpackedDir('abc'))
    expect(opened.melody.notes).toEqual([{ t: 1, d: 1, p: 60 }])
    expect(opened.lyrics.source).toBe('transcribed')
    expect(await fs.readFile(path.join(opened.dir, 'instrumental.m4a'), 'utf8')).toBe('backing track')
    expect(await fs.readFile(path.join(opened.dir, 'vocals.m4a'), 'utf8')).toBe('guide vocal')
  })

  it('unpacks only plain file names, whatever a song file lists', async () => {
    // A song file from somewhere else could list files with folders in their names.
    await fs.mkdir(songsDir, { recursive: true })
    await addSong(
      'trap',
      { files: { instrumental: '../escaped.m4a', vocals: 'sub/inner.m4a', cover: '../../cover-escaped.jpg', video: '.hidden.mp4' } },
      { 'sub/inner.m4a': 'x', '.hidden.mp4': 'x' },
    )
    await library.scan()
    expect(library.list()[0].hasCover).toBe(false)
    const { dir } = await library.open('trap')

    expect((await fs.readdir(dir)).sort()).toEqual(['.unpacked', 'lyrics.json', 'melody.json'])
    const everything = (await fs.readdir(root, { recursive: true })).map(String)
    expect(everything.filter((name) => /escaped|inner|hidden/.test(name))).toEqual([])
  })

  it('refuses a song file with entries that point outside it', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    await addSong('evil', { files: { instrumental: 'instrumental.m4a' } }, { '../escaped.m4a': 'x' })
    await addSong('good')
    await library.scan()
    expect(library.list().map((song) => song.id)).toEqual(['good'])
    expect((await fs.readdir(root, { recursive: true })).map(String).filter((name) => name.includes('escaped'))).toEqual([])
  })

  it('unpacks a song once, and again only when its file has changed', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    const file = await addSong('abc')
    await library.scan()
    const { dir } = await library.open('abc')
    // A copy of the audio in another key is kept beside the original.
    await fs.writeFile(path.join(dir, 'instrumental.key+2.m4a'), 'shifted')
    await library.open('abc')
    expect(await exists(path.join(dir, 'instrumental.key+2.m4a'))).toBe(true)

    await addSong('abc', {}, { 'instrumental.m4a': 'a new backing track' })
    const later = new Date(Date.now() + 5000)
    await fs.utimes(file, later, later)
    await library.open('abc')
    expect(await fs.readFile(path.join(dir, 'instrumental.m4a'), 'utf8')).toBe('a new backing track')
    expect(await exists(path.join(dir, 'instrumental.key+2.m4a'))).toBe(false)
  })

  it('says so when a song has gone', async () => {
    await library.scan()
    await expect(library.open('missing')).rejects.toThrow('That song is no longer in the library.')
  })

  it('forgets a song and clears what it had unpacked, leaving the file to the caller', async () => {
    await fs.mkdir(songsDir, { recursive: true })
    const file = await addSong('abc', { files: { instrumental: 'instrumental.m4a', cover: 'cover.jpg' } }, { 'cover.jpg': 'jpeg bytes' })
    await library.scan()
    await library.open('abc')

    expect(await library.forget('abc')).toBe(file)
    expect(library.has('abc')).toBe(false)
    expect(await exists(library.unpackedDir('abc'))).toBe(false)
    expect(await exists(library.coverPath('abc'))).toBe(false)
    expect(await exists(file)).toBe(true) // the app moves it to the Trash itself
    expect(await library.forget('abc')).toBeUndefined()
  })
})
