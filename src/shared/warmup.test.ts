import { describe, expect, it } from 'vitest'
import { comfortable, EXERCISES, judgeRound, lengthOf, planExercise, RangeFinder, targetAt, type Round, type Sung } from './warmup'

const FRAME = 1 / 60
const exercise = (id: string) => EXERCISES.find((each) => each.id === id)!

/** Feed a finder a voice whose pitch at each moment is given by `pitch` (null for silence). */
function listen(finder: RangeFinder, seconds: number, pitch: (time: number) => number | null, from = 0): number {
  for (let time = from; time < from + seconds; time += FRAME) finder.push(time, pitch(time))
  return from + seconds
}

describe('RangeFinder', () => {
  it('finds both ends of a slide up and back down', () => {
    const finder = new RangeFinder()
    // Four seconds up from A2 (45) to E4 (64), then four back down.
    listen(finder, 8, (time) => (time < 4 ? 45 + (19 * time) / 4 : 64 - (19 * (time - 4)) / 4))
    expect(finder.result()).toEqual({ low: 45, high: 64 })
  })

  it('is not fooled by a squeak, a cough, or a pitch nobody sings', () => {
    const finder = new RangeFinder()
    let now = listen(finder, 1, () => 50)
    now = listen(finder, 0.08, () => 81, now) // a squeak: too short to count
    now = listen(finder, 0.3, () => null, now)
    now = listen(finder, 1, () => 58, now)
    now = listen(finder, 1, () => 20, now) // far below any voice: a rumble
    listen(finder, 0.2, (time) => (Math.floor(time * 60) % 2 ? 40 : 70), now) // jumping about
    expect(finder.result()).toEqual({ low: 50, high: 58 })
  })

  it('keeps listening while the two ends are too close to be a range', () => {
    const finder = new RangeFinder()
    expect(finder.heard).toBeNull()
    listen(finder, 2, (time) => 50 + time)
    expect(finder.heard).toEqual({ low: 50, high: 52 })
    expect(finder.result()).toBeNull()
  })
})

describe('comfortable', () => {
  it('leaves off the very ends of a range, unless it is narrow already', () => {
    expect(comfortable({ low: 45, high: 64 })).toEqual({ low: 46, high: 62 })
    expect(comfortable({ low: 50, high: 56 })).toEqual({ low: 50, high: 56 })
  })
})

describe('planExercise', () => {
  const range = { low: 45, high: 64 } // comfortable: 46 to 62

  it('keeps every note of every exercise inside the comfortable range', () => {
    for (const each of EXERCISES) {
      const rounds = planExercise(each, range)
      expect(rounds.length, each.id).toBeGreaterThan(0)
      for (const note of rounds.flatMap((round) => round.notes)) {
        for (const pitch of [note.p, note.to ?? note.p]) {
          expect(pitch, each.id).toBeGreaterThanOrEqual(46)
          expect(pitch, each.id).toBeLessThanOrEqual(62)
        }
      }
    }
  })

  it('starts at the bottom and climbs until the top note reaches the top', () => {
    const rounds = planExercise(exercise('scale'), range)
    expect(rounds[0].root).toBe(46)
    expect(rounds.map((round) => round.root)).toEqual([...rounds.map((round) => round.root)].sort((a, b) => a - b))
    // A five-note scale spans seven semitones: its last round tops out at or just under 62.
    const top = Math.max(...rounds.at(-1)!.notes.map((note) => note.p))
    expect(top).toBeGreaterThan(60)
    expect(top).toBeLessThanOrEqual(62)
  })

  it('takes bigger steps over a wide range rather than more rounds', () => {
    const rounds = planExercise(exercise('hum'), { low: 36, high: 84 })
    expect(rounds.length).toBeLessThanOrEqual(7)
    expect(rounds[1].root - rounds[0].root).toBeGreaterThan(1)
  })

  it('narrows a pattern that is wider than the range', () => {
    const rounds = planExercise(exercise('chord'), { low: 50, high: 57 }) // seven semitones; the chord wants twelve
    expect(rounds.length).toBe(1)
    expect(Math.max(...rounds[0].notes.map((note) => note.p))).toBe(57)
    expect(Math.min(...rounds[0].notes.map((note) => note.p))).toBe(50)
  })

  it('slides the siren over the whole comfortable range and back', () => {
    const [up, down] = planExercise(exercise('siren'), range)[0].notes
    expect([up.p, up.to, down.p, down.to]).toEqual([46, 62, 62, 46])
    expect(targetAt(up, up.t + up.d / 2)).toBe(54)
    expect(targetAt(up, up.t - 0.1)).toBeNull()
  })

  it('gives each round a cue before the singing and a rest after it', () => {
    const [round] = planExercise(exercise('scale'), range)
    expect(Math.max(...round.cue.map((cue) => cue.t))).toBeLessThan(round.notes[0].t)
    const last = round.notes.at(-1)!
    expect(round.length).toBeGreaterThan(last.t + last.d)
    expect(lengthOf([round, round])).toBeCloseTo(round.length * 2)
  })
})

describe('judgeRound', () => {
  const range = { low: 45, high: 64 }
  /** Someone singing a round, `off` semitones away from what it asks, silent where `quiet` says. */
  function sing(round: Round, off = 0, quiet: (time: number) => boolean = () => false): Sung[] {
    const sung: Sung[] = []
    for (let t = 0; t < round.length; t += FRAME) {
      const note = round.notes.find((each) => targetAt(each, t) != null)
      sung.push({ t, midi: note && !quiet(t) ? targetAt(note, t)! + off : null })
    }
    return sung
  }

  it('counts every step sung on pitch, and forgives a slightly flat voice', () => {
    const [round] = planExercise(exercise('scale'), range)
    expect(judgeRound(round, sing(round)).share).toBe(1)
    expect(judgeRound(round, sing(round, -0.5)).share).toBe(1)
  })

  it('does not count steps sung a tone out, or not sung at all', () => {
    const [round] = planExercise(exercise('scale'), range)
    expect(judgeRound(round, sing(round, 2)).share).toBe(0)
    expect(judgeRound(round, []).share).toBe(0)
    // Only the first four notes sung.
    const part = judgeRound(round, sing(round, 0, (time) => time > round.notes[4].t))
    expect(part.hits).toEqual([true, true, true, true, false, false, false, false, false])
  })

  it('does not hold the start of a step against the singer: that is the guide note and the voice arriving', () => {
    const [round] = planExercise(exercise('hum'), range)
    const late = sing(round, 0, (time) => round.notes.some((note) => time >= note.t && time < note.t + note.d * 0.3))
    expect(judgeRound(round, late).share).toBe(1)
  })

  it('judges a slide by how much of it was followed, loosely', () => {
    const [round] = planExercise(exercise('lipRoll'), range)
    expect(judgeRound(round, sing(round, 1.5)).share).toBe(1)
    expect(judgeRound(round, sing(round, 5)).share).toBe(0)
    const half = judgeRound(round, sing(round, 0, (time) => time > round.notes[1].t))
    expect(half.share).toBeGreaterThan(0.4)
    expect(half.share).toBeLessThan(0.6)
    expect(half.hits).toEqual([true, false])
  })
})
