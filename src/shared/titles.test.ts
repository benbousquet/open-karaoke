import { describe, expect, it } from 'vitest'
import { tidyTitle } from './titles'

describe('tidyTitle', () => {
  it('drops the kind of upload from brackets', () => {
    expect(tidyTitle('Night Train (Official Music Video)')).toBe('Night Train')
    expect(tidyTitle('Night Train [Official Video] [4K]')).toBe('Night Train')
    expect(tidyTitle('夜の列車【公式ミュージックビデオ】')).toBe('夜の列車')
    expect(tidyTitle('Night Train (Lyric Video)')).toBe('Night Train')
  })

  it('keeps brackets that are part of the song', () => {
    expect(tidyTitle('Night Train (Movie Ver.)')).toBe('Night Train (Movie Ver.)')
    expect(tidyTitle('Night Train (feat. Mika) [Official Video]')).toBe('Night Train (feat. Mika)')
    expect(tidyTitle('Night Train (Live at the Harbour)')).toBe('Night Train (Live at the Harbour)')
  })

  it('drops the same words trailing after a dash or a bar', () => {
    expect(tidyTitle('Night Train - Official Music Video')).toBe('Night Train')
    expect(tidyTitle('Night Train | Lyrics')).toBe('Night Train')
  })

  it('drops the artist from the front when it is known', () => {
    expect(tidyTitle('The Lanterns - Night Train [Official Music Video]', 'The Lanterns')).toBe('Night Train')
    expect(tidyTitle('THE LANTERNS – Night Train', 'The Lanterns')).toBe('Night Train')
    expect(tidyTitle('The Lanterns - Night Train', 'The Lanterns - Topic')).toBe('Night Train')
    expect(tidyTitle('The Lanterns - Night Train', 'TheLanternsVEVO')).toBe('The Lanterns - Night Train')
  })

  it('leaves a title alone rather than empty it', () => {
    expect(tidyTitle('[Official Video]')).toBe('[Official Video]')
    expect(tidyTitle('The Lanterns - ', 'The Lanterns')).toBe('The Lanterns -')
    expect(tidyTitle('Night Train', 'Night Train')).toBe('Night Train')
  })
})
