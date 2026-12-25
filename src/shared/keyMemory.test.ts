import { describe, expect, it } from 'vitest'
import { keyMemoryName } from './keyMemory'

describe('keyMemoryName', () => {
  it('keeps each singer and each song apart', () => {
    expect(keyMemoryName('Mika', 'song1')).not.toBe(keyMemoryName('Ren', 'song1'))
    expect(keyMemoryName('Mika', 'song1')).not.toBe(keyMemoryName('Mika', 'song2'))
  })

  it('treats the same name typed differently as one person', () => {
    expect(keyMemoryName(' mika ', 'song1')).toBe(keyMemoryName('Mika', 'song1'))
    expect(keyMemoryName('', 'song1')).toBe(keyMemoryName('   ', 'song1'))
  })
})
