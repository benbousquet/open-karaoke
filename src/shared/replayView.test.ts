import { describe, expect, it } from 'vitest'
import { replayLine } from './replayView'
import { TraceRecorder } from './trace'
import type { Note } from './types'

const notes: Note[] = [
  { t: 1, d: 1, p: 60 },
  { t: 3, d: 1, p: 67 },
]

describe('what a replay draws', () => {
  it('puts the voice beside the note it was aimed at, whatever octave it was sung in', () => {
    const recorder = new TraceRecorder()
    for (let frame = 0; frame < 250; frame++) {
      const time = frame / 50 + 0.001
      // The first note an octave low, the second an octave high; silent between.
      recorder.push(time, time >= 1 && time < 2 ? 48.2 : time >= 3 && time < 4 ? 79.1 : null)
    }
    const line = replayLine(notes, recorder.finish()!)!
    const at = (time: number) => line.points.find((point) => point.time >= time)!.pitch
    expect(at(1.5)).toBeCloseTo(60.2, 5)
    expect(at(3.5)).toBeCloseTo(67.1, 5)
    expect(at(2.5)).toBeNull()
    expect(line.start).toBeLessThan(0.05)
    // A replay begins where the singing does, not in the silence before it.
    expect(line.sungFrom).toBeCloseTo(1, 1)
    expect(line.end).toBeGreaterThan(4.9)
    // Room for every note and everything sung at them.
    expect(line.low).toBeLessThanOrEqual(58)
    expect(line.high).toBeGreaterThanOrEqual(69.1)
  })

  it('draws a voice just before or after a note beside that note, and leaves stray sound where it was', () => {
    const recorder = new TraceRecorder()
    recorder.push(0.8, 72.5) // a breath early for the first note
    recorder.push(2.2, 84) // just after it
    recorder.push(10, 30) // nowhere near anything
    const line = replayLine(notes, recorder.finish()!)!
    const voiced = line.points.filter((point) => point.pitch != null)
    expect(voiced[0].pitch).toBeCloseTo(60.5, 5)
    expect(voiced[1].pitch).toBeCloseTo(60, 5)
    expect(voiced[2].pitch).toBe(30)
  })

  it('still has somewhere to draw when the chart has no notes', () => {
    const recorder = new TraceRecorder()
    recorder.push(1, 60)
    const line = replayLine([], recorder.finish()!)!
    expect(line.high).toBeGreaterThan(line.low)
  })
})
