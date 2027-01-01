import { describe, expect, it } from 'vitest'
import { FRAME_OVERDUE_MS, STAND_IN_EVERY_MS, startHeartbeat, type Clocks } from './heartbeat'

/** Clocks moved by hand: `frame()` draws one frame, `pass(ms)` lets time go by with none. */
function handClocks() {
  let now = 0
  let nextId = 1
  const frames = new Map<number, (now: number) => void>()
  const timers: { ms: number; due: number; run: () => void }[] = []
  const advance = (ms: number) => {
    const until = now + ms
    for (;;) {
      const next = timers.filter((timer) => timer.due <= until).sort((a, b) => a.due - b.due)[0]
      if (!next) break
      now = next.due
      next.due += next.ms
      next.run()
    }
    now = until
  }
  const clocks: Clocks = {
    requestFrame: (callback) => {
      frames.set(nextId, callback)
      return nextId++
    },
    cancelFrame: (id) => void frames.delete(id),
    every: (ms, run) => {
      const timer = { ms, due: now + ms, run }
      timers.push(timer)
      return () => void timers.splice(timers.indexOf(timer), 1)
    },
    now: () => now,
  }
  return {
    clocks,
    pass: advance,
    frame(after = 16) {
      advance(after)
      const waiting = [...frames.values()]
      frames.clear()
      waiting.forEach((callback) => callback(now))
    },
  }
}

describe('startHeartbeat', () => {
  it('steps once for each frame while the window is drawing', () => {
    const { clocks, frame } = handClocks()
    const steps: number[] = []
    startHeartbeat((now) => steps.push(now), clocks)
    for (let count = 0; count < 30; count++) frame()
    expect(steps).toHaveLength(30)
    expect(steps[29]).toBe(480)
  })

  it('keeps stepping from a timer when frames stop coming', () => {
    const { clocks, frame, pass } = handClocks()
    const steps: number[] = []
    startHeartbeat((now) => steps.push(now), clocks)
    frame()
    steps.length = 0
    pass(1000)
    // Nothing until a frame is overdue, then one step every stand-in interval.
    expect(steps[0]).toBeGreaterThanOrEqual(16 + FRAME_OVERDUE_MS)
    expect(steps.length).toBeGreaterThanOrEqual(Math.floor((1000 - FRAME_OVERDUE_MS) / STAND_IN_EVERY_MS) - 1)
    expect(Math.max(...steps.slice(1).map((at, index) => at - steps[index]))).toBe(STAND_IN_EVERY_MS)
  })

  it('never lets the window go unstepped from the start, even if it never draws', () => {
    const { clocks, pass } = handClocks()
    let steps = 0
    startHeartbeat(() => steps++, clocks)
    pass(500)
    expect(steps).toBeGreaterThan(10)
  })

  it('leaves the stepping to the frames again once they come back', () => {
    const { clocks, frame, pass } = handClocks()
    let steps = 0
    startHeartbeat(() => steps++, clocks)
    pass(400)
    frame()
    steps = 0
    for (let count = 0; count < 60; count++) frame()
    expect(steps).toBe(60)
  })

  it('stops both the frames and the timer', () => {
    const { clocks, frame, pass } = handClocks()
    let steps = 0
    const stop = startHeartbeat(() => steps++, clocks)
    frame()
    stop()
    steps = 0
    frame()
    pass(1000)
    expect(steps).toBe(0)
  })
})
