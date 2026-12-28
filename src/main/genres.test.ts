import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CatalogueEntry } from '@shared/genre'
import { Genres } from './genres'

const file = () => path.join(mkdtempSync(path.join(tmpdir(), 'genres-')), 'genres.json')
const noWait = () => Promise.resolve()
const song = { id: 'a1', title: 'Harbour Lanterns', artist: 'The Tidewater Band' }

/** A catalogue that answers from a table and remembers what it was asked. */
function catalogue(answers: Record<string, CatalogueEntry[]>) {
  const asked: string[] = []
  const ask = async (address: string) => {
    const url = new URL(address)
    asked.push(`${url.searchParams.get('entity')}:${url.searchParams.get('term')}`)
    return answers[url.searchParams.get('entity') ?? ''] ?? []
  }
  return { ask, asked }
}

describe('Genres', () => {
  it('asks once about a song and remembers the answer between runs', async () => {
    const where = file()
    const shop = catalogue({ song: [{ artistName: 'The Tidewater Band', primaryGenreName: 'Folk' }] })
    let told = 0
    const genres = new Genres(where, shop.ask, noWait)
    expect(genres.of('a1')).toBeNull()
    await genres.fill([song], () => told++)
    expect(genres.of('a1')).toBe('Folk')
    expect(told).toBe(1)
    expect(shop.asked).toEqual(['song:The Tidewater Band Harbour Lanterns'])

    const later = new Genres(where, shop.ask, noWait)
    expect(later.of('a1')).toBe('Folk')
    await later.fill([song], () => told++)
    expect(shop.asked.length).toBe(1)
  })

  it('asks about the artist when no song there is theirs', async () => {
    const shop = catalogue({ song: [{ artistName: 'Someone Else', primaryGenreName: 'Country' }], musicArtist: [{ artistName: 'The Tidewater Band', primaryGenreName: 'Folk' }] })
    const genres = new Genres(file(), shop.ask, noWait)
    await genres.fill([song], () => undefined)
    expect(genres.of('a1')).toBe('Folk')
    expect(shop.asked).toEqual(['song:The Tidewater Band Harbour Lanterns', 'musicArtist:The Tidewater Band'])
  })

  it('waits between questions', async () => {
    const waits: number[] = []
    const shop = catalogue({})
    const genres = new Genres(file(), shop.ask, async (ms) => void waits.push(ms))
    await genres.fill([song, { ...song, id: 'b2' }], () => undefined)
    expect(shop.asked.length).toBe(4)
    expect(waits.length).toBe(3)
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(3000)
  })

  it('does not ask again straight away about a song the catalogue did not know', async () => {
    const where = file()
    const shop = catalogue({})
    await new Genres(where, shop.ask, noWait).fill([song], () => undefined)
    const asked = shop.asked.length
    await new Genres(where, shop.ask, noWait).fill([song], () => undefined)
    expect(shop.asked.length).toBe(asked)
    // ...but does once the answer is old.
    const old = JSON.parse(readFileSync(where, 'utf8'))
    old.a1.at = '2020-01-01T00:00:00.000Z'
    writeFileSync(where, JSON.stringify(old))
    await new Genres(where, shop.ask, noWait).fill([song], () => undefined)
    expect(shop.asked.length).toBeGreaterThan(asked)
  })

  it('gives up quietly when the catalogue cannot be reached, and carries on next time', async () => {
    const where = file()
    const offline = new Genres(where, async () => Promise.reject(new Error('offline')), noWait)
    await offline.fill([song], () => undefined)
    expect(offline.of('a1')).toBeNull()
    const shop = catalogue({ song: [{ artistName: 'The Tidewater Band', primaryGenreName: 'Folk' }] })
    const online = new Genres(where, shop.ask, noWait)
    await online.fill([song], () => undefined)
    expect(online.of('a1')).toBe('Folk')
  })

  it('forgets a song that has left the library', async () => {
    const shop = catalogue({ song: [{ artistName: 'The Tidewater Band', primaryGenreName: 'Folk' }] })
    const genres = new Genres(file(), shop.ask, noWait)
    await genres.fill([song], () => undefined)
    genres.forget('a1')
    expect(genres.of('a1')).toBeNull()
  })
})
