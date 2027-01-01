import { describe, expect, it } from 'vitest'
import { ScoreKeeper } from './scoring'
import { inKey, looksSung, MAX_TRACE_SLOTS, parseTrace, pitchOf, readings, rescore, secondsOf, timeOf, TRACE_STEP, TraceRecorder, type Trace } from './trace'
import type { Note } from './types'

/** Forty notes, a second apart, each 0.8 s long. */
const notes: Note[] = Array.from({ length: 40 }, (_, index) => ({ t: 2 + index, d: 0.8, p: 60 + (index % 7) }))

/** A made-up number between 0 and 1 that is the same every run. */
const noise = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/**
 * Sing the notes into a recorder at 60 frames a second, as the stage does.
 * @param voice what the singer's pitch is at `time` while `note` sounds, or null for silence
 */
function sing(voice: (note: Note, time: number, frame: number) => number | null, until = 43, against = notes): Trace {
  const recorder = new TraceRecorder()
  const keeper = new ScoreKeeper(against)
  for (let frame = 0; frame / 60 < until; frame++) {
    const time = 1 + frame / 60
    const index = keeper.noteAt(time)
    recorder.push(time, index < 0 ? null : voice(against[index], time, frame))
  }
  return recorder.finish()!
}
/** Roughly a person: a little flat or sharp per note, with vibrato and jitter. */
const person = (note: Note, time: number, frame: number) => note.p + (noise(note.t) - 0.5) * 0.6 + 0.25 * Math.sin(time * 2 * Math.PI * 5.5) + (noise(frame) - 0.5) * 0.1

describe('writing a trace down', () => {
  it('keeps one reading per step, whatever the frame rate', () => {
    const trace = sing(person)
    const sung = readings(trace)!
    expect(trace.first).toBe(Math.floor(1 / TRACE_STEP))
    expect(Math.abs(secondsOf(sung.length) - 43)).toBeLessThan(0.1)
    expect(timeOf(trace, 0)).toBeCloseTo(1.01, 5)
    // Silence between notes, a pitch on them.
    expect(pitchOf(sung[0])).toBeNull()
    expect(pitchOf(sung[Math.floor((2.4 - 1) / TRACE_STEP)])).toBeGreaterThan(59)
  })

  it('holds the voice across a skipped frame or two, and leaves a long gap silent', () => {
    const recorder = new TraceRecorder()
    recorder.push(1.0, 60)
    recorder.push(1.06, 61) // two steps skipped
    recorder.push(2.0, 62) // a long gap
    const sung = readings(recorder.finish()!)!
    expect([...sung.slice(0, 4)]).toEqual([6000, 6000, 6000, 6100])
    expect(sung[10]).toBe(-1)
    expect(sung[sung.length - 1]).toBe(6200)
  })

  it('forgets what was sung after a point the song is wound back to', () => {
    const recorder = new TraceRecorder()
    for (let frame = 0; frame < 300; frame++) recorder.push(1 + frame / 60, 60)
    recorder.rewindTo(3)
    expect(readings(recorder.finish()!)!.length).toBe(Math.floor(3 / TRACE_STEP) - Math.floor(1 / TRACE_STEP))
    recorder.push(3.0, 64)
    expect(pitchOf(readings(recorder.finish()!)!.at(-1)!)).toBe(64)
  })

  it('writes nothing for a song nobody sang, and ignores nonsense', () => {
    const recorder = new TraceRecorder()
    expect(recorder.finish()).toBeNull()
    recorder.push(Number.NaN, 60)
    recorder.push(-1, 60)
    expect(recorder.finish()).toBeNull()
    recorder.push(1, 999)
    recorder.push(1.02, Number.NaN)
    expect([...readings(recorder.finish()!)!]).toEqual([12700, -1])
  })
})

describe('reading a trace from somewhere else', () => {
  it('takes a real one', () => {
    const trace = sing(person)
    expect(parseTrace(JSON.parse(JSON.stringify(trace)))).toEqual(trace)
    // A four-minute song is a few tens of kilobytes, and it is numbers: there is no sound in it.
    expect(JSON.stringify(trace).length).toBeLessThan(6000)
  })

  it('refuses anything else', () => {
    const trace = sing(person)
    expect(parseTrace(null)).toBeNull()
    expect(parseTrace({ ...trace, v: 2 })).toBeNull()
    expect(parseTrace({ ...trace, first: -1 })).toBeNull()
    expect(parseTrace({ ...trace, first: 1.5 })).toBeNull()
    expect(parseTrace({ ...trace, p: '' })).toBeNull()
    expect(parseTrace({ ...trace, p: 'not base64!' })).toBeNull()
    expect(parseTrace({ ...trace, p: 'AA==' })).toBeNull() // an odd number of bytes
    expect(parseTrace({ ...trace, p: btoa(String.fromCharCode(0xff, 0x7f)) })).toBeNull() // a pitch no voice has
    expect(parseTrace({ ...trace, p: btoa('\u0000\u0000'.repeat(MAX_TRACE_SLOTS + 1)) })).toBeNull()
  })
})

describe('working the score out again', () => {
  it('gives what the stage gave, near enough', () => {
    // The stage feeds the keeper every frame; the trace keeps one reading in fifty a second.
    const live = new ScoreKeeper(notes, 'hard')
    const recorder = new TraceRecorder()
    for (let frame = 0; frame / 60 < 43; frame++) {
      const time = 1 + frame / 60
      const index = live.noteAt(time)
      // Off the note for the first third of each one.
      const pitch = index < 0 ? null : time - notes[index].t < 0.27 ? notes[index].p + 2 : notes[index].p + 0.2
      live.update(time, 1 / 60, pitch)
      recorder.push(time, pitch)
    }
    const again = rescore(notes, 'hard', recorder.finish()!)!
    expect(again.full).toBe(true)
    expect(Math.abs(again.summary.score - live.summary().score)).toBeLessThan(2)
    expect(again.summary.notesTotal).toBe(40)
  })

  it('is judged in the key it was sung in, and by the chosen mode', () => {
    const up = inKey(notes, 3)
    const trace = sing(person, 43, up)
    expect(rescore(up, 'easy', trace)!.summary.score).toBeGreaterThan(90)
    // Against the notes in their original key the same singing is three semitones out.
    expect(rescore(notes, 'hard', trace)!.summary.score).toBeLessThan(20)
    // Two semitones off counts in easy and not in hard.
    const off = sing((note) => note.p + 1.8 + (noise(note.t) - 0.5) * 0.2)
    expect(rescore(notes, 'easy', off)!.summary.score).toBeGreaterThan(90)
    expect(rescore(notes, 'hard', off)!.summary.score).toBeLessThan(10)
  })

  it('knows a run that stopped early from one sung through', () => {
    expect(rescore(notes, 'hard', sing(person, 20))!.full).toBe(false)
    expect(rescore(notes, 'hard', sing(person, 43))!.full).toBe(true)
    expect(rescore([], 'hard', sing(person))!.full).toBe(false)
  })

  it('does not count a trace that only claims to reach the end of the song', () => {
    // Two seconds of readings, said to begin just before the last note: every note "has gone by",
    // but the trace ran across almost none of them.
    const recorder = new TraceRecorder()
    for (let frame = 0; frame < 120; frame++) recorder.push(40.5 + frame / 60, 66)
    const late = recorder.finish()!
    expect(rescore(notes, 'hard', late)!.summary.notesTotal).toBe(40)
    expect(rescore(notes, 'hard', late)!.full).toBe(false)
  })

  it('takes one pass over the notes, however the chart is shaped', () => {
    // Thousands of notes bunched at the start and a long trace after them: the shape that made
    // every reading walk every note.
    const many: Note[] = Array.from({ length: 30_000 }, (_, index) => ({ t: index * 0.001, d: 0.001, p: 60 }))
    const recorder = new TraceRecorder()
    for (let slot = 0; slot < 60_000; slot++) recorder.push(slot * 0.02 + 0.001, 60)
    const started = performance.now()
    expect(rescore(many, 'hard', recorder.finish()!)).not.toBeNull()
    expect(performance.now() - started).toBeLessThan(1500)
  })
})

describe('telling a voice from a fake', () => {
  it('passes singing', () => {
    expect(looksSung(notes, sing(person))).toBeNull()
    // Even a very good singer wavers.
    expect(looksSung(notes, sing((note, time, frame) => note.p + 0.08 * Math.sin(time * 35) + (noise(frame) - 0.5) * 0.12))).toBeNull()
  })

  it('turns away the chart’s own notes sent back', () => {
    expect(looksSung(notes, sing((note) => note.p))).toBe('sits exactly on the notes')
    // An octave up is the same thing.
    expect(looksSung(notes, sing((note) => note.p + 12))).toBe('sits exactly on the notes')
  })

  it('turns away a line that holds the same distance from every note', () => {
    expect(looksSung(notes, sing((note) => note.p + 0.3))).toBe('does not waver')
  })

  it('turns away a trace with hardly any singing in it', () => {
    expect(looksSung(notes, sing(person, 4))).toBe('hardly any singing')
    expect(looksSung(notes, sing(() => null))).toBe('hardly any singing')
  })
})
