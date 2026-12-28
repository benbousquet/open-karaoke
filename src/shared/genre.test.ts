import { describe, expect, it } from 'vitest'
import { catalogueAddress, chooseGenre, sameArtist, songSearch } from './genre'

describe('asking the catalogue', () => {
  it('searches for the song by its plain name', () => {
    expect(songSearch('Harbour Lanterns (Official Video)', 'The Tidewater Band')).toBe('The Tidewater Band Harbour Lanterns')
    expect(songSearch('Harbour Lanterns', '')).toBe('Harbour Lanterns')
  })
  it('puts the words safely into an address', () => {
    const address = new URL(catalogueAddress('Tide & Water 灯り', 'song'))
    expect(address.host).toBe('itunes.apple.com')
    expect(address.searchParams.get('term')).toBe('Tide & Water 灯り')
    expect(address.searchParams.get('entity')).toBe('song')
  })
})

describe('sameArtist', () => {
  it('sees through channel names and spacing', () => {
    expect(sameArtist('The Tidewater Band', 'the tidewater band')).toBe(true)
    expect(sameArtist('TidewaterVEVO', 'Tidewater')).toBe(true)
    expect(sameArtist('Tidewater', 'Lanternfish')).toBe(false)
    expect(sameArtist('', 'Tidewater')).toBe(false)
  })
})

describe('chooseGenre', () => {
  const songs = [
    { artistName: 'Someone Else', trackName: 'Harbour Lanterns', primaryGenreName: 'Country' },
    { artistName: 'The Tidewater Band', trackName: 'Harbour Lanterns', primaryGenreName: 'Folk' },
  ]
  it('believes a song by the right artist over the first answer', () => {
    expect(chooseGenre('The Tidewater Band', songs, [])).toBe('Folk')
  })
  it('falls back on the artist when no song is theirs', () => {
    expect(chooseGenre('Lanternfish', songs, [{ artistName: 'Lanternfish', primaryGenreName: 'Electronic' }])).toBe('Electronic')
  })
  it('takes the first artist on trust when the name is written in another alphabet', () => {
    expect(chooseGenre('灯台', [], [{ artistName: 'Todai', primaryGenreName: 'J-Pop' }])).toBe('J-Pop')
  })
  it('does not count "Music" as a genre, and admits it when nothing is known', () => {
    expect(chooseGenre('Lanternfish', [], [{ artistName: 'Lanternfish', primaryGenreName: 'Music' }])).toBeNull()
    expect(chooseGenre('Lanternfish', [], [])).toBeNull()
  })
})
