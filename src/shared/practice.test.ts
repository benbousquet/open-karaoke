import { describe, expect, it } from 'vitest'
import { attemptWindow, compareAttempts, countInAt, growPart, judgeAttempt, lineNear, markedPart, notesIn, nudgePart, partKey, partOfLines, progressOf, stepPart, type Sample } from './practice'
import { ScoreKeeper } from './scoring'
import type { Note } from './types'

const lines = [
  { start: 10, end: 14 },
  { start: 15, end: 19 },
  { start: 30, end: 34 },
  { start: 35, end: 39 },
]
const bounds = { start: 0, end: 60 }

describe('choosing a part', () => {
  it('makes a part of whole lines, in either order and within the song', () => {
    expect(partOfLines(lines, 2, 1)).toEqual({ start: 15, end: 34, firstLine: 1, lastLine: 2, marked: false })
    expect(partOfLines(lines, -3, 99)).toMatchObject({ firstLine: 0, lastLine: 3 })
    expect(partOfLines([], 0, 0)).toBeNull()
  })

  it('marks a part by hand, keeps it in the song and never too short', () => {
    expect(markedPart(lines, 33, 16, bounds)).toEqual({ start: 16, end: 33, firstLine: 1, lastLine: 2, marked: true })
    expect(markedPart(lines, 20, 20.2, bounds)).toMatchObject({ start: 20, end: 21, firstLine: -1, lastLine: -1 })
    expect(markedPart(lines, 59.8, 70, bounds)).toMatchObject({ start: 59, end: 60 })
  })

  it('steps to the previous and next line, keeping the number of lines', () => {
    const one = partOfLines(lines, 1, 1)!
    expect(stepPart(lines, one, 1)).toMatchObject({ firstLine: 2, lastLine: 2 })
    expect(stepPart(lines, one, -1)).toMatchObject({ firstLine: 0, lastLine: 0 })
    const two = partOfLines(lines, 2, 3)!
    expect(stepPart(lines, two, 1)).toMatchObject({ firstLine: 2, lastLine: 3 }) // already at the end
    expect(stepPart(lines, two, -1)).toMatchObject({ firstLine: 1, lastLine: 2 })
    expect(stepPart(lines, partOfLines(lines, 0, 0)!, -1)).toMatchObject({ firstLine: 0, lastLine: 0 })
  })

  it('steps off a marked part onto the line beside it', () => {
    const marked = markedPart(lines, 16, 18, bounds)
    expect(stepPart(lines, marked, 1)).toMatchObject({ firstLine: 2, lastLine: 2, marked: false })
    expect(stepPart(lines, marked, -1)).toMatchObject({ firstLine: 0, lastLine: 0 })
    // One that touches no line goes to the nearest.
    expect(stepPart(lines, markedPart(lines, 22, 24, bounds), 1)).toMatchObject({ firstLine: 1 })
  })

  it('grows and shrinks by a line, down to one', () => {
    const one = partOfLines(lines, 1, 1)!
    const two = growPart(lines, one, 1)
    expect(two).toMatchObject({ firstLine: 1, lastLine: 2, end: 34 })
    expect(growPart(lines, two, -1)).toMatchObject({ firstLine: 1, lastLine: 1 })
    expect(growPart(lines, one, -1)).toMatchObject({ firstLine: 1, lastLine: 1 })
    expect(growPart(lines, partOfLines(lines, 3, 3)!, 1)).toMatchObject({ lastLine: 3 })
  })

  it('nudges an edge, which marks the part', () => {
    const one = partOfLines(lines, 1, 1)!
    expect(nudgePart(lines, one, 'start', -0.5, bounds)).toMatchObject({ start: 14.5, end: 19, marked: true })
    expect(nudgePart(lines, one, 'end', 0.5, bounds)).toMatchObject({ start: 15, end: 19.5 })
    // An edge never crosses the other.
    expect(nudgePart(lines, one, 'start', 10, bounds)).toMatchObject({ start: 18, end: 19 })
  })

  it('finds the line nearest a time', () => {
    expect(lineNear(lines, 16)).toBe(1)
    expect(lineNear(lines, 23)).toBe(1)
    expect(lineNear(lines, 28)).toBe(2)
    expect(lineNear([], 3)).toBe(-1)
  })

  it('tells parts apart', () => {
    expect(partKey(partOfLines(lines, 1, 1)!)).toBe(partKey(partOfLines(lines, 1, 1)!))
    expect(partKey(partOfLines(lines, 1, 1)!)).not.toBe(partKey(partOfLines(lines, 1, 2)!))
  })
})

const notes: Note[] = [
  { t: 9.9, d: 1, p: 60 }, // drawn a touch before its line begins
  { t: 11, d: 1, p: 62 },
  { t: 12.5, d: 1, p: 64 },
  { t: 15, d: 1, p: 65 },
  { t: 18.5, d: 1, p: 67 }, // rings on past the end of its line
]

describe('an attempt in time', () => {
  it('takes the notes that begin in the part', () => {
    expect(notesIn(notes, lines[0])).toEqual({ first: 0, last: 2 })
    expect(notesIn(notes, lines[1])).toEqual({ first: 3, last: 4 })
    expect(notesIn(notes, lines[2])).toBeNull()
  })

  it('comes in early by the count-in and runs past the last note', () => {
    const window = attemptWindow(lines[1], notes, 3, 1, bounds)
    expect(window.from).toBe(12)
    expect(window.until).toBeCloseTo(19.95)
  })

  it('counts in for the same real time at any speed', () => {
    // At half speed three real seconds are a second and a half of the song.
    expect(attemptWindow(lines[1], notes, 3, 0.5, bounds).from).toBe(13.5)
    expect(attemptWindow(lines[0], notes, 30, 1, bounds).from).toBe(0)
    expect(countInAt(13.5, 15, 0.5, 3)).toBe(3)
    expect(countInAt(14.6, 15, 0.5, 3)).toBe(1)
    expect(countInAt(15, 15, 0.5, 3)).toBeNull()
    expect(countInAt(10, 15, 1, 3)).toBeNull()
  })

  it('waits for a late microphone', () => {
    expect(attemptWindow(lines[1], notes, 3, 1, bounds, 0.2).until).toBeCloseTo(20.15)
  })
})

/** Sing `midi` from `from` to `to`, a reading every 20 ms, through a real scorer. */
function sing(keeper: ScoreKeeper, samples: Sample[], from: number, to: number, midi: number): void {
  for (let at = from; at < to - 1e-9; at += 0.02) {
    keeper.update(at, 0.02, midi)
    samples.push({ at, midi, dt: 0.02 })
  }
}

function attempt(plan: (keeper: ScoreKeeper, samples: Sample[]) => void, tempo = 1) {
  const keeper = new ScoreKeeper(notes, 'hard')
  const samples: Sample[] = []
  plan(keeper, samples)
  samples.sort((a, b) => a.at - b.at)
  return judgeAttempt(notes, notesIn(notes, lines[0]), (index) => keeper.share(index), samples, tempo, [
    {
      start: 10,
      end: 14,
      words: [
        { t: 10, d: 1, text: 'one ' },
        { t: 11, d: 1, text: 'two ' },
        { t: 12.5, d: 1, text: 'three' },
      ],
    },
  ])
}

describe('judging an attempt', () => {
  it('praises singing every note on pitch and on time', () => {
    const report = attempt((keeper, samples) => {
      sing(keeper, samples, 9.95, 10.9, 60)
      sing(keeper, samples, 11.05, 12, 62)
      sing(keeper, samples, 12.55, 13.5, 64)
    })
    expect(report.accuracy).toBeGreaterThan(90)
    expect(report.grade).toBe('great')
    expect(report).toMatchObject({ hit: 3, total: 3 })
    expect(report.notes.map((mark) => mark.verdict)).toEqual(['hit', 'hit', 'hit'])
    expect(report.pitch?.lean).toBe('on')
    expect(report.timing?.lean).toBe('on')
    expect(report.words.map((word) => word.verdict)).toEqual(['hit', 'hit', 'hit'])
  })

  it('says which notes were flat, sharp or not sung, and names the words', () => {
    const report = attempt((keeper, samples) => {
      sing(keeper, samples, 9.9, 10.9, 58.2) // nearly two semitones under
      sing(keeper, samples, 11, 12, 63.6) // well over
      // the third is not sung
    })
    expect(report.notes.map((mark) => mark.verdict)).toEqual(['flat', 'sharp', 'missed'])
    expect(report.notes[0].offset).toBeCloseTo(-1.8)
    expect(report.notes[2].offset).toBeNull()
    expect(report.hit).toBe(0)
    expect(report.grade).toBe('rough')
    expect(report.words).toEqual([
      { text: 'one', t: 10, verdict: 'flat' },
      { text: 'two', t: 11, verdict: 'sharp' },
      { text: 'three', t: 12.5, verdict: 'missed' },
    ])
  })

  it('hears singing in another octave as the right note', () => {
    const report = attempt((keeper, samples) => sing(keeper, samples, 9.9, 10.9, 48))
    expect(report.notes[0].verdict).toBe('hit')
  })

  it('tells late from early', () => {
    const late = attempt((keeper, samples) => {
      sing(keeper, samples, 10.2, 10.9, 60)
      sing(keeper, samples, 11.3, 12, 62)
      sing(keeper, samples, 12.8, 13.5, 64)
    })
    expect(late.timing).toMatchObject({ lean: 'late' })
    expect(late.timing!.ms).toBeGreaterThan(250)
    expect(late.notes.every((mark) => mark.timing === 'late')).toBe(true)

    const early = attempt((keeper, samples) => {
      sing(keeper, samples, 9.7, 10.6, 60)
      sing(keeper, samples, 10.8, 11.7, 62)
      sing(keeper, samples, 12.3, 13.2, 64)
    })
    expect(early.timing).toMatchObject({ lean: 'early' })
    expect(early.notes[1].timing).toBe('early')
  })

  it('says how late in real time when the music is slowed', () => {
    const plan = (keeper: ScoreKeeper, samples: Sample[]) => {
      sing(keeper, samples, 10.1, 10.9, 60)
      sing(keeper, samples, 11.2, 12, 62)
      sing(keeper, samples, 12.7, 13.5, 64)
    }
    // A fifth of a second of the song is two fifths of a second at half speed.
    expect(attempt(plan, 1).timing!.ms).toBeCloseTo(200, -1)
    expect(attempt(plan, 0.5).timing!.ms).toBeCloseTo(400, -1)
  })

  it('knows silence from bad singing', () => {
    const report = attempt(() => undefined)
    expect(report).toMatchObject({ accuracy: 0, grade: 'silent', pitch: null, timing: null })
    expect(report.notes.every((mark) => mark.verdict === 'missed')).toBe(true)
  })

  it('leans flat when the whole part sits under the notes', () => {
    const report = attempt((keeper, samples) => {
      sing(keeper, samples, 9.9, 10.9, 59.3)
      sing(keeper, samples, 11, 12, 61.3)
      sing(keeper, samples, 12.5, 13.5, 63.3)
    })
    expect(report.hit).toBe(3)
    expect(report.pitch).toMatchObject({ lean: 'flat' })
    expect(report.pitch!.offset).toBeCloseTo(-0.7)
  })

  it('has nothing to say about a part with no notes', () => {
    expect(judgeAttempt(notes, null, () => 0, [])).toMatchObject({ accuracy: 0, total: 0, grade: 'silent', notes: [], words: [] })
  })
})

describe('comparing attempts', () => {
  const poor = attempt((keeper, samples) => sing(keeper, samples, 9.9, 10.9, 60))
  const better = attempt((keeper, samples) => {
    sing(keeper, samples, 9.9, 10.9, 60)
    sing(keeper, samples, 11, 12, 62)
  })

  it('sees an improvement, and which notes were fixed', () => {
    const change = compareAttempts(poor, better)
    expect(change.trend).toBe('better')
    expect(change.points).toBeGreaterThan(25)
    expect(change).toMatchObject({ fixed: 1, lost: 0 })
  })

  it('sees a step back, and no change', () => {
    expect(compareAttempts(better, poor)).toMatchObject({ trend: 'worse', fixed: 0, lost: 1 })
    expect(compareAttempts(better, better)).toMatchObject({ trend: 'same', points: 0, fixed: 0, lost: 0, tighter: 0 })
  })

  it('follows a run of attempts', () => {
    expect(progressOf([])).toBeNull()
    expect(progressOf([{ accuracy: 40 }])).toEqual({ count: 1, best: 0, latestIsBest: false, sinceFirst: 0 })
    expect(progressOf([{ accuracy: 40 }, { accuracy: 70 }, { accuracy: 55 }])).toEqual({ count: 3, best: 1, latestIsBest: false, sinceFirst: 15 })
    expect(progressOf([{ accuracy: 40 }, { accuracy: 55 }, { accuracy: 70 }])).toMatchObject({ best: 2, latestIsBest: true, sinceFirst: 30 })
  })
})
