import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toChart } from '@shared/chart'
import type { SongEdit } from '@shared/edit'
import { features } from '@shared/features'
import { setCloudAllowed } from './cloud'

vi.mock('./relay', () => ({ RELAY: 'http://127.0.0.1:1' }))
const { findChart, withChart } = await import('./charts')

// These tests are of the feature itself, which is not switched on for users yet.
beforeAll(() => void (features.sharedCharts = true))
afterAll(() => void (features.sharedCharts = false))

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
    expect(await withChart(ID, 240.5, rough, base)).toEqual({ outcome: 'lyrics and notes', song: tuned })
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

  it('asks nothing at all while the feature is not switched on', async () => {
    const chart = JSON.stringify(await toChart(tuned, ID, 240, true))
    reply = () => ({ status: 200, body: chart })
    asked = []
    features.sharedCharts = false
    try {
      expect(await findChart(ID, 240, base)).toBeNull()
      expect(asked).toEqual([])
    } finally {
      features.sharedCharts = true
    }
  })

  it('finds nothing when the relay cannot be reached', async () => {
    expect(await findChart(ID, 240, 'http://127.0.0.1:1')).toBeNull()
  })
})
