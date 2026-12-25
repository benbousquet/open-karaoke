import { describe, expect, it } from 'vitest'
import { TechniqueSpotter, type Technique } from './techniques'
import type { Note } from './types'

const FPS = 60
// A phrase-ending note, then two notes that run straight into each other.
const notes: Note[] = [
  { t: 1, d: 1.5, p: 60 },
  { t: 4, d: 1, p: 62 },
  { t: 5, d: 1, p: 60 },
]

function noteAt(time: number): number {
  return notes.findIndex((note) => note.t <= time && time < note.t + note.d)
}

/** Sing `pitchAt` through the notes and collect what was spotted. */
function sing(pitchAt: (time: number) => number | null, until = 7): Technique[] {
  const spotter = new TechniqueSpotter(notes)
  const found: Technique[] = []
  for (let frame = 0; frame < until * FPS; frame++) {
    const time = frame / FPS
    found.push(...spotter.push(time, pitchAt(time), noteAt(time), false))
  }
  return found
}

const firstNoteOnly = (pitch: (time: number) => number) => (time: number) => (time >= 1 && time < 2.5 ? pitch(time) : null)

describe('TechniqueSpotter', () => {
  it('finds nothing in plain, accurate singing', () => {
    expect(sing((t) => (t < 1 ? null : t < 2.5 ? 60 : t < 4 ? null : t < 5 ? 62 : t < 6 ? 60 : null))).toEqual([])
  })

  it('spots a scoop: starting a semitone under and sliding up', () => {
    const scoop = firstNoteOnly((t) => Math.min(60, 58.9 + (t - 1) * 6))
    expect(sing(scoop)).toEqual(['scoop'])
  })

  it('does not call a note that stays flat a scoop', () => {
    expect(sing(firstNoteOnly(() => 59))).toEqual([])
  })

  it('spots a turn: a quick flick up and back', () => {
    const turn = firstNoteOnly((t) => (t > 1.8 && t < 1.9 ? 61 : 60))
    expect(sing(turn)).toEqual(['turn'])
  })

  it('does not call a step to a new pitch a turn', () => {
    expect(sing(firstNoteOnly((t) => (t > 1.8 ? 60.9 : 60)))).toEqual([])
  })

  it('spots a fall at the end of a phrase', () => {
    const fall = (t: number) => (t < 1 || t > 2.6 ? null : t < 2.3 ? 60 : 60 - (t - 2.3) * 7)
    expect(sing(fall)).toEqual(['fall'])
  })

  it('does not call moving down to the next note a fall', () => {
    // Slides from the second note down toward the third, which follows directly.
    const legato = (t: number) => (t < 4 || t >= 6 ? null : t < 4.8 ? 62 : t < 5 ? 62 - (t - 4.8) * 10 : 60)
    expect(sing(legato)).not.toContain('fall')
  })

  it('ignores turns while vibrato is being heard', () => {
    const spotter = new TechniqueSpotter(notes)
    const found: Technique[] = []
    for (let frame = 0; frame < 3 * FPS; frame++) {
      const time = frame / FPS
      const sung = time >= 1 && time < 2.5 ? 60 + 0.7 * Math.sin(2 * Math.PI * 6 * time) : null
      found.push(...spotter.push(time, sung, noteAt(time), true))
    }
    expect(found).not.toContain('turn')
  })
})
