import { afterEach, describe, expect, it, vi } from 'vitest'
import { PhoneMic } from './phoneMic'

/** A pretend microphone: counts what was opened and what was given back. */
function pretendPhone(options: { refuse?: boolean } = {}) {
  const counts = { asked: 0, tracksStopped: 0, contextsClosed: 0, timers: 0, timersCleared: 0 }
  let allow: (() => void) | null = null
  const stream = { getTracks: () => [{ stop: () => void counts.tracksStopped++ }] }
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: () => {
        counts.asked++
        // Permission is answered only when the test says so, as a person would take a moment.
        return new Promise((resolve, reject) => (allow = () => (options.refuse ? reject(new Error('denied')) : resolve(stream))))
      },
    },
  })
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = 48_000
      createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined })
      createMediaStreamSource = () => ({ connect: () => undefined })
      close = async () => void counts.contextsClosed++
    },
  )
  vi.stubGlobal('window', { setInterval: () => ++counts.timers })
  vi.stubGlobal('clearInterval', (timer: number) => void (timer && counts.timersCleared++))
  return { counts, answer: () => allow?.() }
}

afterEach(() => vi.unstubAllGlobals())

describe('this phone as the microphone', () => {
  it('listens once allowed, and gives everything back when stopped', async () => {
    const phone = pretendPhone()
    const mic = new PhoneMic(() => undefined)
    const started = mic.start()
    phone.answer()
    expect(await started).toBe(true)
    expect(mic.on).toBe(true)
    expect(phone.counts.timers).toBe(1)

    await mic.stop()
    expect(mic.on).toBe(false)
    expect(phone.counts).toMatchObject({ tracksStopped: 1, contextsClosed: 1, timersCleared: 1 })
  })

  it('asks for the microphone once, however many times the switch is tapped while it starts', async () => {
    const phone = pretendPhone()
    const mic = new PhoneMic(() => undefined)
    const first = mic.start()
    const second = mic.start()
    phone.answer()
    await Promise.all([first, second])
    expect(phone.counts.asked).toBe(1)
    expect(phone.counts.timers).toBe(1)
  })

  it('does not go on listening when it is stopped before it has finished starting', async () => {
    const phone = pretendPhone()
    const mic = new PhoneMic(() => undefined)
    const started = mic.start()
    await mic.stop() // the singer changed their mind while the phone was still asking
    phone.answer()
    expect(await started).toBe(false)
    expect(mic.on).toBe(false)
    // What the late answer opened was handed straight back, and nothing is left running.
    expect(phone.counts.tracksStopped).toBe(1)
    expect(phone.counts.timers).toBe(0)
  })

  it('stays off when the microphone is refused, and can be tried again', async () => {
    const phone = pretendPhone({ refuse: true })
    const mic = new PhoneMic(() => undefined)
    const started = mic.start()
    phone.answer()
    expect(await started).toBe(false)
    expect(mic.on).toBe(false)
    void mic.start()
    expect(phone.counts.asked).toBe(2)
  })
})
