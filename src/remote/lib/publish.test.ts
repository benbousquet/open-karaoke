import { describe, expect, it } from 'vitest'
import type { Send } from './api'
import { answered, publishTurn, shouldOffer, withAnswered } from './publish'

const turn = { id: 't1', entry: 'q1', score: 87 }

describe('offering a phone its own turn', () => {
  it('asks only the phone that queued the song, only when it is signed in, and only once', () => {
    expect(shouldOffer(turn, new Set(['q1']), true, [])).toBe(true)
    expect(shouldOffer(turn, new Set(['q2']), true, [])).toBe(false)
    expect(shouldOffer(turn, new Set(['q1']), false, [])).toBe(false)
    expect(shouldOffer(turn, new Set(['q1']), true, ['t1'])).toBe(false)
    expect(shouldOffer(null, new Set(['q1']), true, [])).toBe(false)
  })

  it('remembers what it has been asked, a few turns back', () => {
    expect(answered(null)).toEqual([])
    expect(answered('nonsense')).toEqual([])
    expect(answered('["a",3,"b"]')).toEqual(['a', 'b'])
    expect(withAnswered(['a', 'b'], 'a')).toEqual(['b', 'a'])
    expect(withAnswered(Array.from({ length: 30 }, (_, index) => `t${index}`), 'new')).toHaveLength(20)
  })
})

describe('publishing it', () => {
  const run = { ticket: 'tick', chartId: 'chart', key: 2, mode: 'easy', singer: 'Name on the TV', trace: { v: 1, first: 0, p: 'AAAA' } }

  it('collects the run from the computer and hands it to the relay under the phone’s own name', async () => {
    const asked: string[] = []
    const send = (async (method: string, route: string) => {
      asked.push(`${method} ${route}`)
      return run
    }) as Send
    let posted: { url: string; init: RequestInit } | null = null
    const request = (async (url: RequestInfo | URL, init?: RequestInit) => {
      posted = { url: String(url), init: init ?? {} }
      return new Response(JSON.stringify({ id: 's1', score: 88.4, best: true }), { status: 201 })
    }) as typeof fetch
    expect(await publishTurn(send, 't1', 'Mika', request)).toBe(88.4)
    expect(asked).toEqual(['GET turn/t1'])
    // To the relay's own address, so the phone's cookie goes with it; never to the computer.
    expect(posted!.url).toBe('/scores')
    expect(JSON.parse(String(posted!.init.body))).toEqual({ ...run, singer: 'Mika' })
  })

  it('reports the score that stands when an earlier one was better', async () => {
    const send = (async () => run) as unknown as Send
    const request = (async () => new Response(JSON.stringify({ score: 70, best: false, standing: 91 }), { status: 200 })) as unknown as typeof fetch
    expect(await publishTurn(send, 't1', 'Mika', request)).toBe(91)
  })

  it('says so when the computer will not hand it over, or the relay will not take it', async () => {
    const refusing = (async () => {
      throw new Error('Not yours to publish')
    }) as unknown as Send
    const never = (async () => {
      throw new Error('should not be asked')
    }) as unknown as typeof fetch
    expect(await publishTurn(refusing, 't1', 'Mika', never)).toBeNull()
    const send = (async () => run) as unknown as Send
    const rejecting = (async () => new Response(JSON.stringify({ error: 'no', why: 'not sung' }), { status: 400 })) as unknown as typeof fetch
    expect(await publishTurn(send, 't1', 'Mika', rejecting)).toBeNull()
  })
})
