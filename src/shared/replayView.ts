/**
 * What a replay draws: the chart's notes as bars, and the singer's pitch line
 * over them, each reading moved by whole octaves to sit beside the note it was
 * aimed at (as the singing screen does, since a note counts in any octave).
 */
import { foldToward } from './pitch'
import { pitchOf, readings, timeOf, type Trace } from './trace'
import type { Note } from './types'

export interface ReplayLine {
  /** One point per reading: when it was sung, and where to draw it (null for silence). */
  points: { time: number; pitch: number | null }[]
  /** The lowest and highest pitch to make room for, and when the singing starts and ends. */
  low: number
  high: number
  start: number
  end: number
  /** When the first note is sung at (or the singing starts, if there are no notes): where a replay begins. */
  sungFrom: number
}

/** The note sounding at `time`, or else the nearest one within a second; -1 if none. */
function aimedAt(notes: readonly Note[], time: number, from: number): number {
  let index = from
  while (index < notes.length - 1 && notes[index].t + notes[index].d <= time) index++
  const note = notes[index]
  if (!note) return -1
  if (note.t <= time && time < note.t + note.d) return index
  const before = index > 0 ? notes[index - 1] : null
  const toNext = note.t - time
  const sincePrevious = before ? time - (before.t + before.d) : Infinity
  if (Math.min(Math.abs(toNext), sincePrevious) > 1) return -1
  return sincePrevious < Math.abs(toNext) ? index - 1 : index
}

/**
 * @param notes the chart's notes in the key they were sung in, in order
 */
export function replayLine(notes: readonly Note[], trace: Trace): ReplayLine | null {
  const sung = readings(trace)
  if (!sung) return null
  const points: ReplayLine['points'] = []
  let low = Infinity
  let high = -Infinity
  for (const note of notes) {
    low = Math.min(low, note.p)
    high = Math.max(high, note.p)
  }
  let cursor = 0
  for (let index = 0; index < sung.length; index++) {
    const time = timeOf(trace, index)
    const raw = pitchOf(sung[index])
    if (raw == null) {
      points.push({ time, pitch: null })
      continue
    }
    const aimed = aimedAt(notes, time, cursor)
    if (aimed >= 0) cursor = Math.max(cursor, Math.min(aimed, notes.length - 1))
    const pitch = aimed >= 0 ? foldToward(raw, notes[aimed].p) : raw
    points.push({ time, pitch })
    if (aimed >= 0) {
      low = Math.min(low, pitch)
      high = Math.max(high, pitch)
    }
  }
  if (!Number.isFinite(low)) {
    low = 48
    high = 72
  }
  const start = timeOf(trace, 0)
  const firstSung = points.find((point) => point.pitch != null)?.time ?? start
  return { points, low: low - 2, high: high + 2, start, end: timeOf(trace, sung.length - 1), sungFrom: Math.max(start, Math.min(firstSung, notes[0]?.t ?? firstSung)) }
}
