import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MONITOR,
  HALL,
  HOWL_FLOOR,
  HOWL_MS,
  HOWL_REST_MS,
  HowlGuard,
  LIGHT_REVERB_SECONDS,
  limiterCurve,
  makeImpulse,
  MONITOR_CEILING,
  MONITOR_PRESETS,
  monitorLatencyMs,
  parseMonitor,
  planFx,
  ROOM,
} from './voiceFx'

const energy = (samples: Float32Array, from = 0, to = samples.length) => {
  let sum = 0
  for (let i = from; i < to; i++) sum += samples[i] * samples[i]
  return sum
}

describe('makeImpulse', () => {
  it('is as long as the gap plus the ring, one array per channel', () => {
    const impulse = makeImpulse(HALL, 48000)
    expect(impulse).toHaveLength(2)
    expect(impulse[0]).toHaveLength(Math.round(0.024 * 48000) + Math.round(2.3 * 48000))
    expect(makeImpulse(ROOM, 44100, 1)).toHaveLength(1)
  })

  it('is silent until the first wall answers', () => {
    const [left] = makeImpulse(HALL, 48000)
    expect(energy(left, 0, Math.round(0.024 * 48000))).toBe(0)
  })

  it('has the same energy whatever the room, so rooms are about as loud as each other', () => {
    for (const shape of [ROOM, HALL]) for (const channel of makeImpulse(shape, 48000)) expect(energy(channel)).toBeCloseTo(1, 5)
  })

  it('dies away: the last fifth holds almost none of the energy', () => {
    const [left] = makeImpulse(HALL, 48000)
    expect(energy(left, Math.floor(left.length * 0.8))).toBeLessThan(0.001)
    expect(energy(left, 0, Math.floor(left.length * 0.2))).toBeGreaterThan(0.6)
  })

  it('is the same every time, and different in each ear', () => {
    const one = makeImpulse(ROOM, 48000)
    const two = makeImpulse(ROOM, 48000)
    expect(Array.from(one[0].subarray(400, 420))).toEqual(Array.from(two[0].subarray(400, 420)))
    expect(Array.from(one[0].subarray(400, 420))).not.toEqual(Array.from(one[1].subarray(400, 420)))
  })

  it('has no stray values', () => {
    for (const channel of makeImpulse(HALL, 44100)) expect(channel.every((sample) => Number.isFinite(sample) && Math.abs(sample) < 1)).toBe(true)
  })
})

describe('parseMonitor', () => {
  it('is off, with the usual choices, when nothing was saved', () => {
    expect(parseMonitor(null)).toEqual(DEFAULT_MONITOR)
    expect(DEFAULT_MONITOR.on).toBe(false)
  })
  it('is only on when it clearly says so', () => {
    expect(parseMonitor({ on: 'yes' }).on).toBe(false)
    expect(parseMonitor({ on: 1 }).on).toBe(false)
    expect(parseMonitor({ on: true }).on).toBe(true)
  })
  it('keeps numbers in range and throws out anything odd', () => {
    expect(parseMonitor({ on: true, preset: 'cathedral', amount: 7, volume: -2 })).toEqual({ on: true, preset: DEFAULT_MONITOR.preset, amount: 1, volume: 0 })
    expect(parseMonitor({ amount: Number.NaN, volume: '1' })).toMatchObject({ amount: DEFAULT_MONITOR.amount, volume: DEFAULT_MONITOR.volume })
    expect(parseMonitor({ volume: 99 }).volume).toBe(1.5)
  })
})

describe('planFx', () => {
  it('always plays the voice itself whole', () => {
    for (const preset of MONITOR_PRESETS) expect(planFx(preset, 1, 1).dry).toBe(1)
  })
  it('gives each preset its parts', () => {
    expect(planFx('plain', 1, 1)).toMatchObject({ reverb: null, echo: null })
    expect(planFx('room', 1, 1).reverb?.shape).toEqual(ROOM)
    expect(planFx('room', 1, 1).echo).toBeNull()
    expect(planFx('echo', 1, 1).reverb).toBeNull()
    expect(planFx('echo', 1, 1).echo).not.toBeNull()
    expect(planFx('karaoke', 1, 1).reverb).not.toBeNull()
    expect(planFx('karaoke', 1, 1).echo).not.toBeNull()
  })
  it('scales the effect with the amount, and drops it at none', () => {
    expect(planFx('hall', 0.5, 1).reverb!.level).toBeCloseTo(planFx('hall', 1, 1).reverb!.level / 2)
    expect(planFx('hall', 0, 1).reverb).toBeNull()
    expect(planFx('karaoke', 0, 1)).toMatchObject({ reverb: null, echo: null })
  })
  it('keeps an echo from growing by itself', () => {
    for (const preset of MONITOR_PRESETS) expect(planFx(preset, 1, 1).echo?.shape.feedback ?? 0).toBeLessThan(0.7)
  })
  it('cuts reverbs short and to one channel in efficiency mode', () => {
    const light = planFx('hall', 1, 1, true).reverb!
    expect(light.shape.seconds).toBe(LIGHT_REVERB_SECONDS)
    expect(light.channels).toBe(1)
    expect(planFx('room', 1, 1, true).reverb!.shape.seconds).toBe(ROOM.seconds)
    expect(planFx('hall', 1, 1).reverb!.channels).toBe(2)
  })
})

describe('limiterCurve', () => {
  const curve = limiterCurve(2049, 4)
  const at = (input: number) => curve[Math.round(((input / 4 + 1) / 2) * 2048)]
  it('leaves ordinary sound alone', () => {
    for (const input of [0, 0.1, -0.3, 0.5]) expect(at(input)).toBeCloseTo(input, 2)
  })
  it('never passes the ceiling, however loud the sound', () => {
    expect(Math.max(...curve)).toBeLessThanOrEqual(MONITOR_CEILING)
    expect(Math.min(...curve)).toBeGreaterThanOrEqual(-MONITOR_CEILING)
    expect(at(4)).toBeGreaterThan(0.85)
  })
  it('only ever rises, so it bends sound without folding it', () => {
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1])
  })
})

describe('HowlGuard', () => {
  /** Feed a level for a stretch, a reading every 16 ms; gives the last answer. */
  const feed = (guard: HowlGuard, level: number, from: number, ms: number) => {
    let answer = 1
    for (let now = from; now < from + ms; now += 16) answer = guard.push(level, now)
    return answer
  }

  it('leaves singing alone, loud moments included', () => {
    const guard = new HowlGuard()
    expect(feed(guard, 0.4, 0, 5000)).toBe(1)
    // A shout that pins the meter for less than the time a howl takes.
    expect(feed(guard, 0.95, 5000, HOWL_MS - 100)).toBe(1)
    expect(feed(guard, 0.3, 5000 + HOWL_MS - 100, 500)).toBe(1)
    expect(guard.howls).toBe(0)
  })

  it('cuts the voice when it stays pinned, then brings it back at half', () => {
    const guard = new HowlGuard()
    expect(feed(guard, 1.5, 0, HOWL_MS + 50)).toBe(0)
    expect(guard.howls).toBe(1)
    expect(guard.push(0, HOWL_MS + 200)).toBe(0)
    expect(guard.push(0, HOWL_MS + 50 + HOWL_REST_MS + 50)).toBe(0.5)
  })

  it('does not take a one-frame dip for the end of a howl', () => {
    const guard = new HowlGuard()
    feed(guard, 1, 0, 300)
    guard.push(0.2, 304)
    expect(feed(guard, 1, 320, HOWL_MS)).toBe(0)
  })

  it('turns down further each time, to a floor, and starts over when reset', () => {
    const guard = new HowlGuard()
    let now = 0
    for (let round = 0; round < 6; round++) {
      feed(guard, 2, now, HOWL_MS + 50)
      now += HOWL_MS + 50 + HOWL_REST_MS + 50
    }
    expect(guard.howls).toBe(6)
    expect(guard.trim).toBe(HOWL_FLOOR)
    guard.reset()
    expect(guard.push(0.1, now)).toBe(1)
    expect(guard.howls).toBe(0)
  })
})

describe('monitorLatencyMs', () => {
  it('adds up what the system reports', () => {
    expect(monitorLatencyMs(0.004, 0.005, 0.012)).toBe(21)
    expect(monitorLatencyMs(undefined, 0.005, 0.18)).toBe(185)
  })
  it('says nothing when nothing is reported', () => {
    expect(monitorLatencyMs(undefined, undefined, 0)).toBeNull()
  })
})
