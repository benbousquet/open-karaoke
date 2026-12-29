import { describe, expect, it } from 'vitest'
import { dropStrayNotes } from './strayNotes'
import type { LyricLine, Note } from './types'

const line = (start: number, end: number): LyricLine => ({ start, end, words: [{ t: start, d: end - start, text: 'la' }] })
const note = (t: number, p: number): Note => ({ t, d: 0.4, p })

describe('dropStrayNotes', () => {
  const lines = [line(10, 14), line(16, 20), line(22, 26)]
  const verse = [10, 11, 12, 13, 16, 17, 18, 19, 22, 23, 24, 25].map((t, index) => note(t, 55 + (index % 6) * 2)) // 55 to 65

  it('drops a low rumble in the outro that nobody sings', () => {
    const outro = [40, 41, 42, 43].map((t) => note(t, 38))
    expect(dropStrayNotes([...verse, ...outro], lines)).toEqual(verse)
  })

  it('keeps a wordless ending in the singer’s own range', () => {
    const ooh = [40, 41, 42, 43].map((t) => note(t, 62))
    expect(dropStrayNotes([...verse, ...ooh], lines)).toEqual([...verse, ...ooh])
  })

  it('never drops a note that has a lyric under it, however odd its pitch', () => {
    const odd = [...verse, note(17.5, 30)]
    expect(dropStrayNotes(odd, lines)).toEqual(odd)
  })

  it('leaves everything alone without lyrics, or with too few sung notes to know the range', () => {
    const notes = [note(1, 40), note(2, 80)]
    expect(dropStrayNotes(notes, [])).toBe(notes)
    expect(dropStrayNotes([...verse.slice(0, 3), note(40, 20)], lines)).toHaveLength(4)
  })
})
