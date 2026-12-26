import { describe, expect, it } from 'vitest'
import { foldToward, hzToMidi, midiName, semitonesOff } from './pitch'
import { judgeFrame, magnetise, pitchHint, ScoreKeeper, type ScoringMode } from './scoring'
import type { Note } from './types'

describe('pitch maths', () => {
  it('converts Hz to MIDI', () => {
    expect(hzToMidi(440)).toBeCloseTo(69)
    expect(hzToMidi(261.63)).toBeCloseTo(60, 1)
    expect(midiName(60)).toBe('C4')
  })

  it('ignores octaves when measuring distance', () => {
    expect(semitonesOff(48, 60)).toBe(0)
    expect(semitonesOff(73, 60)).toBe(1)
    expect(semitonesOff(47.5, 60)).toBeCloseTo(-0.5)
    expect(foldToward(47.5, 60)).toBeCloseTo(59.5)
  })
})

const notes: Note[] = [
  { t: 1, d: 1, p: 60 },
  { t: 2.5, d: 0.5, p: 64 },
  { t: 4, d: 1, p: 67 },
]

/** Sing through the song at 100 frames a second using `pitchAt` as the voice. */
function perform(pitchAt: (time: number) => number | null, mode: ScoringMode = 'hard'): ScoreKeeper {
  const keeper = new ScoreKeeper(notes, mode)
  for (let frame = 0; frame < 600; frame++) {
    const time = frame / 100
    keeper.update(time, 0.01, pitchAt(time))
  }
  return keeper
}

describe('ScoreKeeper', () => {
  it('finds the note under the cursor, also after seeking backwards', () => {
    const keeper = new ScoreKeeper(notes)
    expect(keeper.noteAt(0.5)).toBe(-1)
    expect(keeper.noteAt(1.2)).toBe(0)
    expect(keeper.noteAt(4.5)).toBe(2)
    expect(keeper.noteAt(2.6)).toBe(1)
    expect(keeper.noteAt(9)).toBe(-1)
  })

  it('gives a perfect score for singing every note, in any octave', () => {
    const keeper = perform((time) => (time < 2 ? 48 : time < 3.5 ? 64 : 79))
    const summary = keeper.summary()
    expect(summary.score).toBeGreaterThan(98)
    expect(summary).toMatchObject({ notesHit: 3, notesTotal: 3, bestStreak: 3 })
  })

  it('gives nothing for silence', () => {
    expect(perform(() => null).summary()).toMatchObject({ score: 0, notesHit: 0, bestStreak: 0 })
  })

  it('weights notes by length and tracks streaks', () => {
    // Sings the first two notes, misses the last (which is 1 s of 2.5 s total).
    const summary = perform((time) => (time < 2 ? 60 : time < 3.5 ? 64 : null)).summary()
    expect(summary.score).toBeCloseTo(60, 0)
    expect(summary).toMatchObject({ notesHit: 2, bestStreak: 2 })
  })

  it('only counts notes that have gone by when given a time', () => {
    const keeper = perform(() => 60)
    expect(keeper.summary(2.2).notesTotal).toBe(1)
    expect(keeper.summary(2.2).score).toBeGreaterThan(98)
  })

  it('reports whether the singer runs sharp or flat', () => {
    expect(perform(() => 60.4).summary().averageOffset).toBeGreaterThan(0)
  })
})

describe('easy and hard', () => {
  it('judges hard within one semitone and easy within two, fading out by three', () => {
    expect(judgeFrame(61, 60, 'hard')).toBe(1)
    expect(judgeFrame(61.5, 60, 'hard')).toBe(0)
    expect(judgeFrame(62, 60, 'easy')).toBe(1)
    expect(judgeFrame(62.5, 60, 'easy')).toBeCloseTo(0.5)
    expect(judgeFrame(63, 60, 'easy')).toBe(0)
    expect(judgeFrame(null, 60, 'easy')).toBe(0)
    expect(judgeFrame(61, 60)).toBe(1) // hard unless told otherwise
  })

  it('gives a higher score in easy mode to the same slightly-off singing', () => {
    const off = (time: number) => (time < 2 ? 61.6 : time < 3.5 ? 65.6 : 68.6)
    expect(perform(off, 'hard').summary().score).toBe(0)
    expect(perform(off, 'easy').summary().score).toBeCloseTo(100, 0)
  })

  it('forgives a late start in easy mode, but only for someone who then sings', () => {
    const late = (time: number) => (time < 1.2 ? null : time < 2 ? 60 : time < 2.7 ? null : time < 3 ? 64 : time < 4.2 ? null : 67)
    expect(perform(late, 'hard').summary().score).toBeLessThan(85)
    expect(perform(late, 'easy').summary().score).toBeGreaterThan(98)
    expect(perform(() => null, 'easy').summary().score).toBe(0)
  })

  it('pulls the drawn voice onto the bar in easy mode only', () => {
    expect(magnetise(61, 60, 'hard')).toBeCloseTo(61)
    expect(magnetise(49, 60, 'hard')).toBeCloseTo(61) // still folded into the bar's octave
    expect(magnetise(61, 60, 'easy')).toBeCloseTo(60.15)
    expect(magnetise(63.5, 60, 'easy')).toBeCloseTo(63.5) // outside the window: left alone
    // No jump at the edge of the window.
    expect(Math.abs(magnetise(62.99, 60, 'easy') - magnetise(63.01, 60, 'easy'))).toBeLessThan(0.05)
  })
})

describe('pitchHint', () => {
  it('says nothing when no pitch was heard', () => {
    expect(pitchHint(null, 60)).toBeNull()
  })
  it('calls a voice within half a semitone on pitch', () => {
    expect(pitchHint(60.4, 60)).toBe('on')
    expect(pitchHint(59.6, 60)).toBe('on')
  })
  it('tells flat from sharp, in any octave', () => {
    expect(pitchHint(59, 60)).toBe('flat')
    expect(pitchHint(61.2, 60)).toBe('sharp')
    expect(pitchHint(47, 60)).toBe('flat')
    expect(pitchHint(73, 60)).toBe('sharp')
  })
})

describe('winding back', () => {
  const song: Note[] = [
    { t: 0, d: 1, p: 60 },
    { t: 1, d: 1, p: 62 },
    { t: 2, d: 1, p: 64 },
  ]
  it('forgets what was sung from that point on, and keeps what came before', () => {
    const keeper = new ScoreKeeper(song)
    for (let time = 0; time < 3; time += 0.05) keeper.update(time, 0.05, song[Math.min(Math.floor(time), 2)].p)
    expect(keeper.summary().score).toBeGreaterThan(95)
    keeper.rewindTo(1.5)
    expect(keeper.share(0)).toBeGreaterThan(0.95) // finished before the point: kept
    expect(keeper.share(1)).toBe(0) // still sounding at the point: sung again from its start
    expect(keeper.share(2)).toBe(0)
  })
  it('lets the passage be sung again and judged afresh', () => {
    const keeper = new ScoreKeeper(song)
    for (let time = 0; time < 3; time += 0.05) keeper.update(time, 0.05, 40) // all wrong the first time
    keeper.rewindTo(0)
    for (let time = 0; time < 3; time += 0.05) keeper.update(time, 0.05, song[Math.min(Math.floor(time), 2)].p)
    expect(keeper.summary().score).toBeGreaterThan(95)
  })
})
