import { describe, expect, it } from 'vitest'
import { CODE } from '@shared/relayProtocol'
import { Relay } from './relay'

describe('the party’s code', () => {
  it('can be changed while the line is closed, so an old address opens nothing', () => {
    let changes = 0
    const relay = new Relay(
      () => ({ origin: 'http://127.0.0.1:1', token: 't', key: 'k' }),
      () => void changes++,
    )
    const before = relay.url
    relay.renew()
    expect(relay.url).not.toBe(before)
    expect(CODE.test(relay.url.split('/r/')[1])).toBe(true)
    expect(changes).toBe(1)
    expect(relay.state).toBe('off')
  })
})
