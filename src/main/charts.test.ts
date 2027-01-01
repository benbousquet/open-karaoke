import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toChart } from '@shared/chart'
import type { SongEdit } from '@shared/edit'
import { setCloudAllowed } from './cloud'

vi.mock('./relay', () => ({ RELAY: 'http://127.0.0.1:1' }))
const chartsModule = await import('./charts')
const { findChart, withChart } = chartsModule

const ID = 'yKNxeF4KMsY'
const tuned: SongEdit = {
  lines: [{ start: 10, end: 14, words: [{ t: 10, d: 2, text: 'First ' }, { t: 12, d: 2, text: 'line' }] }],
  notes: [{ t: 10, d: 1, p: 64 }],
  span: null,
}
const rough: SongEdit = { lines: [{ start: 1, end: 2, words: [{ t: 1, d: 1, text: 'First line' }] }], notes: [{ t: 1, d: 1, p: 50 }], span: null }

/** A stand-in for the relay: answers with whatever `reply` says. */
let reply: (url: string) => { status: number; body: string }
let asked: string[] = []
const server = http.createServer((request, response) => {
  asked.push(request.url ?? '')
  const { status, body } = reply(request.url ?? '')
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(body)
})
let base = ''
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => server.close())

describe('looking for a shared chart', () => {
  it('asks with the video id and the length, and nothing else', async () => {
    asked = []
    reply = () => ({ status: 404, body: '{}' })
    expect(await findChart(ID, 240.26, base)).toBeNull()
    expect(asked).toEqual([`/charts/${ID}?seconds=240.3`])
  })

  it('lays a chart over a song with the same words', async () => {
    const chart = JSON.stringify(await toChart(tuned, ID, 240, true))
    reply = () => ({ status: 200, body: chart })
    expect(await withChart(ID, 240.5, rough, base)).toEqual({ outcome: 'lyrics and notes', song: tuned, from: null })
  })

  it('takes only the notes when the words differ', async () => {
    const chart = JSON.stringify(await toChart(tuned, ID, 240, true))
    reply = () => ({ status: 200, body: chart })
    const other: SongEdit = { ...rough, lines: [{ start: 1, end: 2, words: [{ t: 1, d: 1, text: 'Other words' }] }] }
    const found = await withChart(ID, 240, other, base)
    expect(found.outcome).toBe('notes only')
    expect(found.song?.lines).toEqual(other.lines)
    expect(found.song?.notes).toEqual(tuned.notes)
  })

  it('leaves the song alone for a recording of another length', async () => {
    const chart = JSON.stringify(await toChart(tuned, ID, 240, true))
    reply = () => ({ status: 200, body: chart })
    expect(await withChart(ID, 300, rough, base)).toEqual({ outcome: 'different recording' })
  })

  it('ignores an answer that is not a chart, or is a chart for another video', async () => {
    reply = () => ({ status: 200, body: '<html>not a chart</html>' })
    expect(await findChart(ID, 240, base)).toBeNull()
    const elsewhere = JSON.stringify(await toChart(tuned, 'AAAAAAAAAAA', 240, true))
    reply = () => ({ status: 200, body: elsewhere })
    expect(await findChart(ID, 240, base)).toBeNull()
  })

  it('asks nothing at all while Open Karaoke cloud is switched off', async () => {
    const chart = JSON.stringify(await toChart(tuned, ID, 240, true))
    reply = () => ({ status: 200, body: chart })
    asked = []
    setCloudAllowed(false)
    try {
      expect(await findChart(ID, 240, base)).toBeNull()
      expect(await withChart(ID, 240, rough, base)).toEqual({ outcome: 'none' })
      expect(asked).toEqual([])
    } finally {
      setCloudAllowed(true)
    }
  })

  it('finds nothing when the relay cannot be reached', async () => {
    expect(await findChart(ID, 240, 'http://127.0.0.1:1')).toBeNull()
  })
})

describe('sharing a chart, and rating one', () => {
  const { shareChart, reportChart, ChartLinks } = chartsModule
  const chartId = '3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b'
  /** What the stand-in relay was sent, and what it answers. */
  let got: { method: string; url: string; authorization: string; body: string }[] = []
  let answer: { status: number; body: string } = { status: 201, body: JSON.stringify({ id: chartId, version: 4 }) }
  const relay = http.createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    got.push({ method: request.method ?? '', url: request.url ?? '', authorization: request.headers.authorization ?? '', body: Buffer.concat(chunks).toString() })
    response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(answer.body)
  })
  let at = ''
  beforeAll(async () => {
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
    at = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`
  })
  afterAll(() => relay.close())

  it('sends the chart and nothing else, as the signed-in account', async () => {
    got = []
    answer = { status: 201, body: JSON.stringify({ id: chartId, version: 4 }) }
    const chart = await toChart(tuned, ID, 240, true)
    expect(await shareChart(chart, 'Bearer tok', at)).toEqual({ ok: true, meta: { id: chartId, version: 4, author: null } })
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ method: 'POST', url: '/charts', authorization: 'Bearer tok' })
    expect(JSON.parse(got[0].body)).toEqual(chart)
    // The words of the song are not in what was sent.
    expect(got[0].body).not.toContain('First')
  })

  it('says why when the relay will not take it', async () => {
    const chart = await toChart(tuned, ID, 240, true)
    for (const [status, why] of [[401, 'signed out'], [429, 'too many'], [451, 'taken down'], [400, 'not accepted']] as const) {
      answer = { status, body: '{"error":"no"}' }
      expect(await shareChart(chart, 'Bearer tok', at)).toEqual({ ok: false, why })
    }
    answer = { status: 201, body: '{"id":"not-an-id","version":1}' }
    expect(await shareChart(chart, 'Bearer tok', at)).toEqual({ ok: false, why: 'not accepted' })
    expect(await shareChart(chart, 'Bearer tok', 'http://127.0.0.1:1')).toEqual({ ok: false, why: 'unreachable' })
  })

  it('sends nothing when signed out, or while Open Karaoke cloud is off', async () => {
    got = []
    const chart = await toChart(tuned, ID, 240, true)
    expect(await shareChart(chart, null, at)).toEqual({ ok: false, why: 'signed out' })
    setCloudAllowed(false)
    try {
      expect(await shareChart(chart, 'Bearer tok', at)).toEqual({ ok: false, why: 'cloud off' })
      expect(await reportChart(chartId, true, 'Bearer tok', at)).toBe('cloud off')
    } finally {
      setCloudAllowed(true)
    }
    expect(got).toEqual([])
  })

  it('rates a chart by its id, and only a real id', async () => {
    got = []
    answer = { status: 200, body: '{"ok":true}' }
    expect(await reportChart(chartId, false, 'Bearer tok', at)).toBeNull()
    expect(got[0]).toMatchObject({ method: 'POST', url: `/charts/${chartId}/report`, body: '{"good":false}' })
    expect(await reportChart('../../account', true, 'Bearer tok', at)).toBe('not accepted')
    expect(got).toHaveLength(1)
  })

  it('tells which chart the relay handed out', async () => {
    const chart = await toChart(tuned, ID, 240, true)
    reply = () => ({ status: 200, body: JSON.stringify({ id: chartId, version: 2, author: 'Mika', ...chart }) })
    expect((await withChart(ID, 240, rough, base)).from).toEqual({ id: chartId, version: 2, author: 'Mika' })
    // An older relay says nothing about which chart it is.
    reply = () => ({ status: 200, body: JSON.stringify(chart) })
    expect((await withChart(ID, 240, rough, base)).from).toBeNull()
  })

  it('remembers which chart each song uses, between runs', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'chart-links-'))
    const file = path.join(folder, 'links.json')
    const links = new ChartLinks(file)
    expect(links.of('song1')).toBeNull()
    links.set('song1', { id: chartId, version: 2, author: 'Mika', mine: false, said: 'good' })
    links.set('song2', { id: chartId, version: 3, author: null, mine: true })
    links.set('song2', null)
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ song1: { id: chartId, version: 2, author: 'Mika', mine: false, said: 'good' } }))
    expect(new ChartLinks(file).of('song1')).toEqual({ id: chartId, version: 2, author: 'Mika', mine: false, said: 'good' })
    // Nonsense in the file is not a link.
    writeFileSync(file, JSON.stringify({ song9: { id: 'x', version: 'many' } }))
    expect(new ChartLinks(file).of('song9')).toBeNull()
    rmSync(folder, { recursive: true, force: true })
  })
})
