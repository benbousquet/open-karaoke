import { describe, expect, it } from 'vitest'
import { randomToken } from './account'
import { parseBoard, parseReplay, parseSubmission, ticketProblem, TICKET_SPARE } from './publicScore'
import { TraceRecorder, type Trace } from './trace'

const chartId = '3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b'
/** A trace `seconds` long. */
function trace(seconds: number): Trace {
  const recorder = new TraceRecorder()
  for (let frame = 0; frame < seconds * 50; frame++) recorder.push(frame / 50 + 0.001, 60)
  return recorder.finish()!
}
const submission = () => ({ ticket: randomToken(), chartId, key: -2, mode: 'easy', singer: '  Mika  ', trace: trace(5) })

describe('a score handed in', () => {
  it('is read piece by piece', () => {
    const sent = submission()
    expect(parseSubmission({ ...sent, score: 100, extra: 'x' })).toEqual({ ...sent, singer: 'Mika' })
  })

  it('is refused if anything about it is off', () => {
    const sent = submission()
    expect(parseSubmission(null)).toBeNull()
    expect(parseSubmission({ ...sent, ticket: 'short' })).toBeNull()
    expect(parseSubmission({ ...sent, chartId: 'x' })).toBeNull()
    expect(parseSubmission({ ...sent, key: 7 })).toBeNull()
    expect(parseSubmission({ ...sent, key: 1.5 })).toBeNull()
    expect(parseSubmission({ ...sent, mode: 'off' })).toBeNull()
    expect(parseSubmission({ ...sent, singer: ' \u200b ' })).toBeNull()
    expect(parseSubmission({ ...sent, trace: { v: 1, first: 0, p: '' } })).toBeNull()
  })
})

describe('a start ticket', () => {
  const issued = 1_000_000
  it('vouches for a run once the singing it covers has really passed', () => {
    const fourMinutes = trace(240)
    expect(ticketProblem(issued, issued + 10_000, fourMinutes)).toBe('too soon')
    expect(ticketProblem(issued, issued + 237_000, fourMinutes)).toBe('too soon')
    expect(ticketProblem(issued, issued + 238_500, fourMinutes)).toBeNull()
    expect(ticketProblem(issued, issued + 300_000, fourMinutes)).toBeNull()
  })

  it('runs out a while after the song', () => {
    const song = trace(60)
    expect(ticketProblem(issued, issued + (60 + TICKET_SPARE - 1) * 1000, song)).toBeNull()
    expect(ticketProblem(issued, issued + (60 + TICKET_SPARE + 1) * 1000, song)).toBe('too late')
  })
})

describe('what the relay sends back', () => {
  const entry = { id: chartId, singer: 'Mika', score: 88.4, mode: 'hard', key: 0, at: '2027-01-01T00:00:00.000Z' }

  it('is a board, with anything that is not a place left out', () => {
    const board = parseBoard({ chart: { id: chartId, version: 2 }, entries: [entry, { ...entry, score: 400 }, { ...entry, id: 'x' }, 'nonsense', { ...entry, singer: 'x'.repeat(90), extra: 1 }] })
    expect(board.chart).toEqual({ id: chartId, version: 2 })
    expect(board.entries).toHaveLength(2)
    expect(board.entries[0]).toEqual(entry)
    expect(board.entries[1].singer).toHaveLength(40)
    expect(parseBoard('nonsense')).toEqual({ chart: null, entries: [] })
    expect(parseBoard({ chart: { id: 'x', version: 1 }, entries: [] }).chart).toBeNull()
  })

  it('is a replay, or nothing', () => {
    const replay = { entry, chart: { id: chartId, version: 2, videoId: 'dQw4w9WgXcQ' }, notes: [[1, 0.5, 60]], trace: trace(2) }
    expect(parseReplay(replay)).toEqual(replay)
    expect(parseReplay({ ...replay, notes: [[1, 'x', 60]] })).toBeNull()
    expect(parseReplay({ ...replay, trace: null })).toBeNull()
    expect(parseReplay({ ...replay, entry: { ...entry, mode: 'off' } })).toBeNull()
    expect(parseReplay(null)).toBeNull()
  })
})
