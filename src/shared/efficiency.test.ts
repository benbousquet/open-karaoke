import { describe, expect, it } from 'vitest'
import { EFFICIENCY_CHANGES, effectsFor, FrameWatch, LATE_FRAME_MS, mayProcess, ROUGH_STRETCHES, STRETCH_MS } from './efficiency'

describe('mayProcess', () => {
  it('always lets songs be processed with the mode off', () => {
    for (const phase of ['idle', 'playing', 'paused', 'results'] as const) expect(mayProcess(false, phase)).toBe(true)
  })

  it('holds processing while a song is being sung, paused or not', () => {
    expect(mayProcess(true, 'playing')).toBe(false)
    expect(mayProcess(true, 'paused')).toBe(false)
  })

  it('lets it carry on once the singing is over', () => {
    expect(mayProcess(true, 'results')).toBe(true)
    expect(mayProcess(true, 'idle')).toBe(true)
  })
})

describe('effectsFor', () => {
  const full = effectsFor({ on: false })
  const light = effectsFor({ on: true })

  it('draws everything with the mode off', () => {
    expect(full.still).toBe(false)
    expect(full.sky).toMatchObject({ crystals: true, piling: true, shootingStars: true, pointer: true, tour: true, fps: 0 })
    expect(full.stage).toMatchObject({ stars: true, video: true, glow: true, sparks: true, mapEvery: 1 })
    expect(full.report).toEqual({ digits3d: true, show: true })
    expect(full.homeCycles).toBe(true)
  })

  it('holds things still for reduced motion without taking them away', () => {
    const calm = effectsFor({ on: false }, true)
    expect(calm.still).toBe(true)
    expect(calm.sky).toEqual(full.sky)
    expect(calm.stage).toEqual(full.stage)
    expect(calm.report.digits3d).toBe(true)
  })

  it('draws much less with the mode on', () => {
    expect(light.still).toBe(true)
    expect(light.sky.stars).toBeLessThan(full.sky.stars / 2)
    expect(light.sky.dust).toBeLessThan(full.sky.dust / 2)
    expect(light.sky.flakes).toBeLessThan(full.sky.flakes / 2)
    expect(light.sky).toMatchObject({ crystals: false, piling: false, shootingStars: false, pointer: false, tour: false, pixelRatio: 1 })
    expect(light.sky.fps).toBeGreaterThan(0)
    expect(light.sky.fps).toBeLessThanOrEqual(15)
    expect(light.stage).toMatchObject({ stars: false, video: false, glow: false, sparks: false })
    expect(light.stage.mapEvery).toBeGreaterThan(1)
    expect(light.report).toEqual({ digits3d: false, show: false })
    expect(light.homeCycles).toBe(false)
  })

  it('is still a sky: there are stars and snow left', () => {
    expect(light.sky.stars).toBeGreaterThan(40)
    expect(light.sky.flakes).toBeGreaterThan(20)
  })

  it('keeps the video when asked to, and changes nothing else', () => {
    const kept = effectsFor({ on: true, keepVideo: true })
    expect(kept.stage.video).toBe(true)
    expect({ ...kept, stage: { ...kept.stage, video: false } }).toEqual(light)
  })

  it('ignores the video choice while the mode is off', () => {
    expect(effectsFor({ on: false, keepVideo: false }).stage.video).toBe(true)
  })

  it('does not hand out one object that a caller could spoil for the next', () => {
    const first = effectsFor({ on: true, keepVideo: true })
    first.stage.video = false
    expect(effectsFor({ on: true, keepVideo: true }).stage.video).toBe(true)
  })

  it('has its changes written down', () => {
    expect(EFFICIENCY_CHANGES.length).toBeGreaterThan(5)
  })
})

describe('FrameWatch', () => {
  const run = (watch: FrameWatch, frameMs: number, forMs: number) => {
    for (let gone = 0; gone < forMs; gone += frameMs) watch.push(frameMs)
  }

  it('is content with a song drawn at full speed', () => {
    const watch = new FrameWatch()
    run(watch, 16.7, 240_000)
    expect(watch.struggling).toBe(false)
  })

  it('is content at thirty frames a second', () => {
    const watch = new FrameWatch()
    run(watch, 33.4, 240_000)
    expect(watch.struggling).toBe(false)
  })

  it('notices frames that keep arriving late', () => {
    const watch = new FrameWatch()
    run(watch, LATE_FRAME_MS + 20, STRETCH_MS * ROUGH_STRETCHES + 1000)
    expect(watch.struggling).toBe(true)
  })

  it('does not take one bad moment for a slow computer', () => {
    const watch = new FrameWatch()
    run(watch, 16.7, 20_000)
    run(watch, 120, STRETCH_MS * (ROUGH_STRETCHES - 1))
    run(watch, 16.7, 120_000)
    expect(watch.struggling).toBe(false)
  })

  it('notices a song that stutters on and off', () => {
    const watch = new FrameWatch()
    for (let round = 0; round < ROUGH_STRETCHES; round++) {
      run(watch, 16.7, STRETCH_MS * 2)
      // Mostly smooth with a hitch every fifth frame: two fifths of the time goes in late frames.
      for (let gone = 0; gone < STRETCH_MS; gone += 4 * 16.7 + 50) {
        for (let smooth = 0; smooth < 4; smooth++) watch.push(16.7)
        watch.push(50)
      }
    }
    expect(watch.struggling).toBe(true)
  })

  it('ignores the window having been hidden', () => {
    const watch = new FrameWatch()
    for (let round = 0; round < 40; round++) {
      run(watch, 16.7, 3000)
      watch.push(30_000)
    }
    expect(watch.struggling).toBe(false)
  })

  it('ignores nonsense', () => {
    const watch = new FrameWatch()
    watch.push(Number.NaN)
    watch.push(-5)
    watch.push(0)
    expect(watch.struggling).toBe(false)
  })
})
