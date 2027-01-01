import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { REMOTE_COMMANDS, type AppState } from '@shared/types'
import { LocalServer, type ServerHooks } from './server'

/**
 * The waiting room, through the computer's own server, as phones meet it.
 * A phone through the internet link meets exactly the same thing: its requests
 * are put to this same server.
 */
const SECRET_TITLE = 'A song nobody outside should hear about'
const state = {
  queue: [{ id: 'q1', title: SECRET_TITLE, singer: 'Host' }],
  nowPlaying: null,
  jobs: [],
  library: [{ id: 's1', title: SECRET_TITLE, artist: 'x', plays: 0 }],
  stage: { phase: 'idle', music: 1, guide: 0, key: 0, time: 0, duration: 0 },
  mics: [],
  micIds: [],
  scoring: 'easy',
} as unknown as AppState

/** Any button of the remote control: pressing one is something only a phone that is in may do. */
const COMMAND = REMOTE_COMMANDS[0]

let changes = 0
let controls: string[] = []
const hooks = {
  remotePage: '',
  state: () => state,
  phonesChanged: () => void changes++,
  control: (command: string) => void controls.push(command),
} as unknown as ServerHooks

/** A phone's live connection: everything the server has said on it so far, as [event, data] pairs. */
async function listen(base: string, client: string, name = '') {
  const abort = new AbortController()
  const response = await fetch(`${base}/events?client=${client}&name=${encodeURIComponent(name)}`, { signal: abort.signal })
  const events: [string, Record<string, unknown>][] = []
  let text = ''
  let ended = false
  const reader = response.body!.getReader()
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        text += new TextDecoder().decode(value)
        for (let cut = text.indexOf('\n\n'); cut >= 0; cut = text.indexOf('\n\n')) {
          const block = text.slice(0, cut)
          text = text.slice(cut + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (event && data) events.push([event, JSON.parse(data) as Record<string, unknown>])
        }
      }
    } catch {
      // closed from this end
    }
    ended = true
  })()
  const until = async (test: () => boolean) => {
    for (let waited = 0; waited < 200 && !test(); waited++) await new Promise((resolve) => setTimeout(resolve, 10))
    return test()
  }
  return { events, until, close: () => abort.abort(), get ended() { return ended }, raw: () => JSON.stringify(events) }
}

describe('the waiting room, as phones meet it', () => {
  let server: LocalServer
  let base = ''
  const as = (client: string) => ({ 'X-Client': client, 'Content-Type': 'application/json' })
  const press = (client: string) => fetch(`${base}/control`, { method: 'POST', headers: as(client), body: JSON.stringify({ action: COMMAND }) })

  // One server for all of these (as one party has). Each test's phones have ids of their own,
  // and each starts with the waiting room switched off.
  let run = 0
  const who = (name: string) => `${name}-${run}`
  const here = () => server.connected.filter((phone) => phone.id.endsWith(`-${run}`))
  beforeAll(async () => {
    server = new LocalServer(hooks)
    await server.start()
    base = `http://127.0.0.1:${server.port}/api/${server.remoteToken}`
  })
  afterAll(() => server.stop())
  beforeEach(() => {
    run++
    changes = 0
    controls = []
    server.setDoor(false, false)
  })

  it('lets phones straight in while it is off', async () => {
    const phone = await listen(base, who('a'), 'Mika')
    expect(await phone.until(() => phone.events.some(([event]) => event === 'state'))).toBe(true)
    expect((await press(who('a'))).status).toBe(200)
    expect(server.door).toEqual({ ask: false, guests: false, waiting: [] })
    phone.close()
  })

  it('keeps a phone waiting, telling it nothing about the party, until it is let in', async () => {
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), 'Mika')
    await phone.until(() => phone.events.length > 0)
    expect(phone.events).toEqual([['door', { standing: 'waiting' }]])
    // The computer sees who is asking, by name and a key, not by the phone's own id.
    expect(server.door.waiting).toHaveLength(1)
    expect(server.door.waiting[0].name).toBe('Mika')
    expect(JSON.stringify(server.door.waiting)).not.toContain(who('a'))
    expect(here()).toEqual([])
    // Everything it asks for is refused, and nothing it sends is acted on.
    for (const route of ['library', 'search?q=anything', 'recommended', 'key?singer=x&songId=s1']) {
      const refused = await fetch(`${base}/${route}`, { headers: as(who('a')) })
      expect(refused.status).toBe(403)
      expect(await refused.text()).not.toContain(SECRET_TITLE)
    }
    expect((await press(who('a'))).status).toBe(403)
    expect((await fetch(`${base}/queue`, { method: 'POST', headers: as(who('a')), body: JSON.stringify({ songId: 's1', singer: 'Mika' }) })).status).toBe(403)
    expect(controls).toEqual([])
    expect(phone.raw()).not.toContain(SECRET_TITLE)

    // Let in: the same connection is told, and then hears about the party like any other phone.
    expect(server.answerDoor(server.door.waiting[0].key, true)).toBe(true)
    expect(await phone.until(() => phone.events.some(([event]) => event === 'state'))).toBe(true)
    expect(phone.events[1]).toEqual(['door', { standing: 'in' }])
    expect(phone.raw()).toContain(SECRET_TITLE)
    expect(here()).toEqual([{ id: who('a'), name: 'Mika' }])
    expect((await press(who('a'))).status).toBe(200)
    expect(controls).toEqual([COMMAND])
    // A reload does not ask again.
    const again = await listen(base, who('a'), 'Mika')
    expect(await again.until(() => again.events.some(([event]) => event === 'state'))).toBe(true)
    expect(server.door.waiting).toEqual([])
    phone.close()
    again.close()
  })

  it('turns a phone away, and lets it ask again', async () => {
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), 'Mika')
    await phone.until(() => phone.events.length > 0)
    server.answerDoor(server.door.waiting[0].key, false)
    expect(await phone.until(() => phone.ended)).toBe(true)
    expect(phone.events.at(-1)).toEqual(['door', { standing: 'away' }])
    const again = await listen(base, who('a'), 'Mika')
    await again.until(() => again.events.length > 0)
    expect(again.events[0]).toEqual(['door', { standing: 'waiting' }])
    again.close()
  })

  it('shows a waiting phone’s name as it changes', async () => {
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), '')
    await phone.until(() => phone.events.length > 0)
    expect((await fetch(`${base}/hello`, { method: 'POST', headers: as(who('a')), body: JSON.stringify({ name: 'Mika' }) })).status).toBe(200)
    expect(server.door.waiting[0].name).toBe('Mika')
    // And it is known by that name once it is in.
    server.answerDoor(server.door.waiting[0].key, true)
    await phone.until(() => phone.events.some(([event]) => event === 'state'))
    expect(here()).toEqual([{ id: who('a'), name: 'Mika' }])
    phone.close()
  })

  it('lets everyone in at once', async () => {
    server.setDoor(true, false)
    const phones = [await listen(base, who('a'), 'A'), await listen(base, who('b'), 'B')]
    await phones[1].until(() => server.door.waiting.length === 2)
    server.letEveryoneIn()
    for (const phone of phones) expect(await phone.until(() => phone.events.some(([event]) => event === 'state'))).toBe(true)
    expect(server.door.waiting).toEqual([])
    for (const phone of phones) phone.close()
  })

  it('leaves phones already at the party in when it is switched on', async () => {
    const early = await listen(base, who('early'), 'E')
    await early.until(() => early.events.length > 0)
    server.setDoor(true, false)
    expect((await press(who('early'))).status).toBe(200)
    const late = await listen(base, who('late'), 'L')
    await late.until(() => late.events.length > 0)
    expect(late.events[0]).toEqual(['door', { standing: 'waiting' }])
    // Switched off again: whoever was at the door comes straight in.
    server.setDoor(false, false)
    expect(await late.until(() => late.events.some(([event]) => event === 'state'))).toBe(true)
    early.close()
    late.close()
  })

  it('lets guests answer the door only when the host allows it', async () => {
    const guest = await listen(base, who('guest'), 'G')
    await guest.until(() => guest.events.length > 0)
    server.setDoor(true, false)
    const newcomer = await listen(base, who('new'), 'N')
    await newcomer.until(() => server.door.waiting.length === 1)
    const { key } = server.door.waiting[0]
    // Not allowed: the guest is not even told anyone is waiting.
    expect(guest.raw()).not.toContain(key)
    expect((await fetch(`${base}/door/${key}/in`, { method: 'POST', headers: as(who('guest')) })).status).toBe(403)
    // Allowed: the guest hears who is at the door, and can answer.
    server.setDoor(true, true)
    expect(await guest.until(() => guest.raw().includes(key))).toBe(true)
    // Someone still outside cannot let themselves in.
    expect((await fetch(`${base}/door/${key}/in`, { method: 'POST', headers: as(who('new')) })).status).toBe(403)
    expect((await fetch(`${base}/door/${key}/in`, { method: 'POST', headers: as(who('guest')) })).status).toBe(200)
    expect(await newcomer.until(() => newcomer.events.some(([event]) => event === 'state'))).toBe(true)
    expect((await fetch(`${base}/door/${key}/in`, { method: 'POST', headers: as(who('guest')) })).status).toBe(404)
    guest.close()
    newcomer.close()
  })

  it('removes a phone so that it must ask again, or blocks it for good', async () => {
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), 'A')
    await phone.until(() => phone.events.length > 0)
    server.answerDoor(server.door.waiting[0].key, true)
    await phone.until(() => phone.events.some(([event]) => event === 'state'))

    server.boot(who('a'), false)
    expect(await phone.until(() => phone.ended)).toBe(true)
    expect(phone.events.at(-1)).toEqual(['door', { standing: 'away' }])
    expect((await press(who('a'))).status).toBe(403)
    const back = await listen(base, who('a'), 'A')
    await back.until(() => back.events.length > 0)
    expect(back.events[0]).toEqual(['door', { standing: 'waiting' }])

    // Blocked while waiting: told so, and cannot ask again.
    server.boot(who('a'), true)
    expect(await back.until(() => back.ended)).toBe(true)
    expect(back.events.at(-1)).toEqual(['door', { standing: 'blocked' }])
    expect(server.door.waiting).toEqual([])
    const blocked = await listen(base, who('a'), 'A')
    await blocked.until(() => blocked.events.length > 0)
    expect(blocked.events[0][0]).toBe('removed')
    expect((await press(who('a'))).status).toBe(403)
  })

  it('with the waiting room off, a removal is a block, as it always was', async () => {
    const phone = await listen(base, who('a'), 'A')
    await phone.until(() => phone.events.length > 0)
    server.boot(who('a'), false)
    expect(await phone.until(() => phone.ended)).toBe(true)
    expect(phone.events.at(-1)?.[0]).toBe('removed')
    expect((await press(who('a'))).status).toBe(403)
  })

  it('tells a phone that asks too often to slow down, without adding it to the door', async () => {
    server.setDoor(true, false)
    for (let ask = 0; ask < 3; ask++) {
      const phone = await listen(base, who('a'), 'A')
      await phone.until(() => server.door.waiting.length === 1)
      server.answerDoor(server.door.waiting[0].key, false)
      await phone.until(() => phone.ended)
    }
    const phone = await listen(base, who('a'), 'A')
    await phone.until(() => phone.events.length > 0)
    expect(phone.events).toEqual([['door', { standing: 'slow down' }]])
    expect(server.door.waiting).toEqual([])
    expect(await phone.until(() => phone.ended)).toBe(true)
  })

  it('forgets a phone that was let in and then left, like any other', async () => {
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), 'A')
    await phone.until(() => server.door.waiting.length === 1)
    server.answerDoor(server.door.waiting[0].key, true)
    await phone.until(() => phone.events.some(([event]) => event === 'state'))
    expect(here()).toHaveLength(1)
    phone.close()
    expect(await phone.until(() => here().length === 0)).toBe(true)
  })

  it('does not hear a phone’s microphone over its direct link unless the phone is in', async () => {
    const heard: string[] = []
    ;(hooks as unknown as { phoneMic(client: string): void }).phoneMic = (client) => void heard.push(client)
    server.setDoor(true, false)
    const phone = await listen(base, who('a'), 'A')
    await phone.until(() => server.door.waiting.length === 1)
    server.directMic(who('a'), [{ t: 1, midi: 60 }])
    expect(heard).toEqual([])
    server.answerDoor(server.door.waiting[0].key, true)
    server.directMic(who('a'), [{ t: 1, midi: 60 }])
    expect(heard).toEqual([who('a')])
    // Put back outside: not heard again.
    server.boot(who('a'), false)
    server.directMic(who('a'), [{ t: 1, midi: 60 }])
    expect(heard).toEqual([who('a')])
    phone.close()
  })

  it('takes only a few requests at a time from one device, whatever ids it makes up', async () => {
    server.setDoor(true, false)
    const fakes = []
    for (let count = 0; count < 5; count++) fakes.push(await listen(base, who(`fake${count}`), ''))
    await fakes[4].until(() => server.door.waiting.length === 5)
    const extra = await listen(base, who('extra'), '')
    await extra.until(() => extra.events.length > 0)
    expect(extra.events).toEqual([['door', { standing: 'slow down' }]])
    expect(server.door.waiting).toHaveLength(5)
    for (const fake of fakes) fake.close()
  })
})
