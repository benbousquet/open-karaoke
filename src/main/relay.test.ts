import { afterEach, describe, expect, it, vi } from 'vitest'
import { CODE } from '@shared/relayProtocol'
import { Relay } from './relay'

afterEach(() => vi.unstubAllGlobals())

/** A line that never connects, so no test reaches a real relay. */
function stubSocket(): void {
  vi.stubGlobal(
    'WebSocket',
    class {
      static OPEN = 1
      readyState = 0
      addEventListener = () => undefined
      close = () => undefined
      send = () => undefined
    },
  )
}
const make = (changed: () => void = () => undefined): Relay => new Relay(() => ({ origin: 'http://127.0.0.1:1', token: 't', key: 'k' }), changed)
const codeOf = (relay: Relay): string => relay.url.split('/r/')[1]

describe('the party’s code', () => {
  it('stays the same while the line is open, and changes when it closes', () => {
    stubSocket()
    let changes = 0
    const relay = make(() => void changes++)
    const first = codeOf(relay)
    relay.start()
    expect(relay.state).toBe('connecting')
    expect(codeOf(relay)).toBe(first)
    relay.stop()
    expect(relay.state).toBe('off')
    expect(codeOf(relay)).not.toBe(first)
    expect(CODE.test(codeOf(relay))).toBe(true)
    expect(changes).toBeGreaterThan(0)
  })

  it('is different for the next opening however the last one ended: an address handed out earlier opens nothing', () => {
    stubSocket()
    const relay = make()
    relay.start() // phones through the internet, and a watch party on top
    const during = codeOf(relay)
    relay.start() // the party ends but phones still use the line: nothing changes yet
    expect(codeOf(relay)).toBe(during)
    relay.stop() // later the internet link is switched off
    relay.start() // and a new party starts
    expect(codeOf(relay)).not.toBe(during)
  })

  it('is left alone by closing a line that was never open', () => {
    const relay = make()
    const first = codeOf(relay)
    relay.stop()
    expect(codeOf(relay)).toBe(first)
  })
})
