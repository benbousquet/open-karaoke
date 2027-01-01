import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppState } from '@shared/types'
import { LocalServer, type ServerHooks } from './server'

/**
 * A phone collecting its own turn, to publish the score under its own account.
 * The run (a pitch trace and its start ticket) goes to the phone that queued
 * the song and to nobody else.
 */
const state = { queue: [], nowPlaying: null, jobs: [], library: [], stage: { phase: 'idle', music: 1, guide: 0, key: 0, time: 0, duration: 0 }, mics: [], micIds: [], scoring: 'easy' } as unknown as AppState
const run = { ticket: 'T'.repeat(43), chartId: 'c1', key: 0, mode: 'easy', singer: 'Mika', trace: { v: 1, first: 0, p: 'AAAA' } }
const claimed: string[] = []
const hooks = {
  remotePage: '',
  state: () => state,
  phonesChanged: () => undefined,
  latestTurn: () => ({ id: 'turn1', entry: 'q1', score: 87 }),
  claimTurn: (id: string, client: string) => {
    claimed.push(`${id} by ${client}`)
    return id === 'turn1' && client === 'phone-a' ? run : null
  },
} as unknown as ServerHooks

const server = new LocalServer(hooks)
let base = ''
beforeAll(async () => {
  await server.start()
  base = `http://127.0.0.1:${server.port}/api/${server.remoteToken}`
})
afterAll(() => server.stop())

describe('a phone’s own turn', () => {
  it('is handed to the phone that queued the song', async () => {
    const response = await fetch(`${base}/turn/turn1`, { headers: { 'X-Client': 'phone-a' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(run)
  })

  it('is refused to any other phone, and to a request that names none', async () => {
    expect((await fetch(`${base}/turn/turn1`, { headers: { 'X-Client': 'phone-b' } })).status).toBe(403)
    expect((await fetch(`${base}/turn/other`, { headers: { 'X-Client': 'phone-a' } })).status).toBe(403)
    expect((await fetch(`${base}/turn/turn1`)).status).toBe(400)
    expect(claimed).toContain('turn1 by phone-b')
  })

  it('is announced to phones with its queue entry and score, and nothing of the run itself', async () => {
    const response = await fetch(`${base}/events?client=phone-a&name=Mika`)
    const reader = response.body!.getReader()
    const { value } = await reader.read()
    await reader.cancel()
    const first = new TextDecoder().decode(value)
    const sent = JSON.parse(first.slice(first.indexOf('{'), first.lastIndexOf('}') + 1)) as { turn: unknown }
    expect(sent.turn).toEqual({ id: 'turn1', entry: 'q1', score: 87 })
    expect(first).not.toContain(run.ticket)
  })
})
