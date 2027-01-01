import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomToken } from '@shared/account'
import { TraceRecorder } from '@shared/trace'
import { setCloudAllowed } from './cloud'

vi.mock('./relay', () => ({ RELAY: 'http://127.0.0.1:1' }))
const { fetchBoard, fetchReplay, publishScore, startTicket, Turns } = await import('./scores')

const chartId = '3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b'
const trace = (() => {
  const recorder = new TraceRecorder()
  for (let frame = 0; frame < 100; frame++) recorder.push(frame / 50 + 0.001, 60)
  return recorder.finish()!
})()

/** A stand-in for the relay. */
let got: { method: string; url: string; authorization: string; body: string }[] = []
let answer: (url: string) => { status: number; body: unknown } = () => ({ status: 200, body: {} })
const relay = http.createServer(async (request, response) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  got.push({ method: request.method ?? '', url: request.url ?? '', authorization: request.headers.authorization ?? '', body: Buffer.concat(chunks).toString() })
  const { status, body } = answer(request.url ?? '')
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
})
let base = ''
beforeAll(async () => {
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`
})
afterAll(() => relay.close())
afterEach(() => {
  got = []
  setCloudAllowed(true)
})

describe('a start ticket', () => {
  it('names the chart and nobody', async () => {
    const ticket = randomToken()
    answer = () => ({ status: 201, body: { ticket } })
    expect(await startTicket(chartId, base)).toBe(ticket)
    expect(got).toEqual([{ method: 'POST', url: '/tickets', authorization: '', body: JSON.stringify({ chartId }) }])
  })

  it('is not asked for while Open Karaoke cloud is off, and comes to nothing if the relay gives none', async () => {
    setCloudAllowed(false)
    expect(await startTicket(chartId, base)).toBeNull()
    expect(got).toEqual([])
    setCloudAllowed(true)
    answer = () => ({ status: 404, body: { error: 'No such chart.' } })
    expect(await startTicket(chartId, base)).toBeNull()
    answer = () => ({ status: 201, body: { ticket: 'not a ticket' } })
    expect(await startTicket(chartId, base)).toBeNull()
    expect(await startTicket('not-a-chart', base)).toBeNull()
    expect(await startTicket(chartId, 'http://127.0.0.1:1')).toBeNull()
  })
})

describe('the runs just sung', () => {
  const run = { songId: 'song1', entry: 'q1', owner: '', singer: 'Mika', key: 2, mode: 'easy' as const, trace, score: 87.2 }
  const ticketed = async (id: string) => randomToken().slice(0, 42) + id[0]

  it('keeps a run that has a ticket, so it can be published later', async () => {
    const turns = new Turns()
    let asked = ''
    turns.begin('song1', chartId, true, async (id) => {
      asked = id
      return 'T'.repeat(43)
    })
    const turn = (await turns.finish(run))!
    expect(asked).toBe(chartId)
    expect(turn).toMatchObject({ songId: 'song1', chartId, ticket: 'T'.repeat(43), key: 2, mode: 'easy', singer: 'Mika', spent: false })
    expect(turns.get(turn.id)).toBe(turn)
    expect(turns.latest).toBe(turn)
    // What is sent: the ticket, the chart, the key and mode, a name and the trace. Not the app's own score.
    const sent = turns.submission(turn, 'Mika K')
    expect(Object.keys(sent).sort()).toEqual(['chartId', 'key', 'mode', 'singer', 'ticket', 'trace'])
    expect(sent.singer).toBe('Mika K')
    expect(turn.spent).toBe(true)
    expect(turns.latest).toBeNull()
  })

  it('asks for no ticket unless public scores are on and the song has a shared chart', async () => {
    const turns = new Turns()
    let asks = 0
    const ticket = async () => {
      asks++
      return 'T'.repeat(43)
    }
    turns.begin('song1', chartId, false, ticket)
    expect(await turns.finish(run)).toBeNull()
    turns.begin('song1', null, true, ticket)
    expect(await turns.finish(run)).toBeNull()
    expect(asks).toBe(0)
  })

  it('keeps nothing without a ticket or a trace, and a ticket vouches for one run', async () => {
    const turns = new Turns()
    turns.begin('song1', chartId, true, async () => null)
    expect(await turns.finish(run)).toBeNull()
    turns.begin('song1', chartId, true, ticketed)
    expect(await turns.finish({ ...run, trace: null })).toBeNull()
    turns.begin('song1', chartId, true, ticketed)
    expect(await turns.finish(run)).not.toBeNull()
    // Sung again without starting again: no second run on the same ticket.
    expect(await turns.finish(run)).toBeNull()
    // A ticket for one song is no use for another.
    turns.begin('song1', chartId, true, ticketed)
    expect(await turns.finish({ ...run, songId: 'song2' })).toBeNull()
  })

  it('remembers only the last few', async () => {
    const turns = new Turns()
    const ids: string[] = []
    for (let count = 0; count < 10; count++) {
      turns.begin('song1', chartId, true, ticketed)
      ids.push((await turns.finish(run))!.id)
    }
    expect(turns.get(ids[0])).toBeNull()
    expect(turns.get(ids[9])).not.toBeNull()
  })
})

describe('publishing', () => {
  const submission = { ticket: 'T'.repeat(43), chartId, key: 0, mode: 'hard' as const, singer: 'Mika', trace }

  it('sends the run as the signed-in account and says how it went', async () => {
    answer = () => ({ status: 201, body: { id: chartId, score: 88.4, best: true } })
    expect(await publishScore(submission, 'Bearer tok', base)).toEqual({ ok: true, score: 88.4, best: true })
    expect(got[0]).toMatchObject({ method: 'POST', url: '/scores', authorization: 'Bearer tok' })
    expect(JSON.parse(got[0].body)).toEqual(submission)
    answer = () => ({ status: 200, body: { score: 70, best: false, standing: 91 } })
    expect(await publishScore(submission, 'Bearer tok', base)).toEqual({ ok: true, score: 70, best: false, standing: 91 })
  })

  it('says why not', async () => {
    for (const [status, body, why] of [[401, {}, 'signed out'], [429, {}, 'too many'], [400, { why: 'ticket' }, 'ticket'], [400, { why: 'not sung' }, 'not sung'], [400, { why: 'silent' }, 'not sung'], [400, { why: 'partial' }, 'not accepted']] as const) {
      answer = () => ({ status, body })
      expect(await publishScore(submission, 'Bearer tok', base)).toEqual({ ok: false, why })
    }
    expect(await publishScore(submission, 'Bearer tok', 'http://127.0.0.1:1')).toEqual({ ok: false, why: 'unreachable' })
  })

  it('sends nothing when signed out, or while Open Karaoke cloud is off', async () => {
    expect(await publishScore(submission, null, base)).toEqual({ ok: false, why: 'signed out' })
    setCloudAllowed(false)
    expect(await publishScore(submission, 'Bearer tok', base)).toEqual({ ok: false, why: 'cloud off' })
    expect(await fetchBoard('dQw4w9WgXcQ', chartId, base)).toBeNull()
    expect(got).toEqual([])
  })
})

describe('boards and replays', () => {
  it('asks for a video’s board, for the chart the song uses, with no account', async () => {
    answer = () => ({ status: 200, body: { chart: { id: chartId, version: 1 }, entries: [{ id: chartId, singer: 'Mika', score: 88, mode: 'hard', key: 0, at: '2027-01-01T00:00:00.000Z' }] } })
    const board = await fetchBoard('dQw4w9WgXcQ', chartId, base)
    expect(board?.entries[0].singer).toBe('Mika')
    expect(got[0]).toMatchObject({ method: 'GET', url: `/scores/dQw4w9WgXcQ?chart=${chartId}`, authorization: '' })
    await fetchBoard('dQw4w9WgXcQ', null, base)
    expect(got[1].url).toBe('/scores/dQw4w9WgXcQ')
  })

  it('asks for a replay only by a real id', async () => {
    answer = () => ({ status: 404, body: {} })
    expect(await fetchReplay(chartId, base)).toBeNull()
    expect(got).toHaveLength(1)
    expect(await fetchReplay('../../account', base)).toBeNull()
    expect(got).toHaveLength(1)
  })
})
