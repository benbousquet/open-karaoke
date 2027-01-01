import { describe, expect, it } from 'vitest'
import { keepFor } from './keep'

describe('keeping a slow answer for a while', () => {
  it('asks once, then gives the same answer until the time is up', async () => {
    let now = 0
    let asked = 0
    const ask = keepFor(1000, async () => ++asked, () => now)
    expect(await ask()).toBe(1)
    now = 1000
    expect(await ask()).toBe(1)
    now = 1001
    expect(await ask()).toBe(2)
    expect(asked).toBe(2)
  })

  it('does not keep a failure', async () => {
    let asked = 0
    const ask = keepFor(1000, async () => {
      if (++asked === 1) throw new Error('no network')
      return 'rows'
    }, () => 0)
    await expect(ask()).rejects.toThrow('no network')
    expect(await ask()).toBe('rows')
  })

  it('shares one question between two askers', async () => {
    let asked = 0
    const ask = keepFor(1000, async () => ++asked, () => 0)
    expect(await Promise.all([ask(), ask()])).toEqual([1, 1])
  })
})
