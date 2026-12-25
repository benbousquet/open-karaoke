import type { PhoneMicReading } from '@shared/types'

/** A phone counts as a microphone while its readings keep arriving this often. */
const ALIVE_MS = 1500
/** A single reading is used for at most this long before it is considered stale. */
const FRESH_MS = 220

export const PHONE_MIC_DELAY_KEY = 'phoneMicDelayMs'
/** Phones add their own audio delay plus the trip over Wi-Fi. */
export const DEFAULT_PHONE_MIC_DELAY_MS = 220

/**
 * Phones standing in for microphones.
 *
 * Each phone works out the pitch itself and sends only that, a few dozen
 * numbers a second, so there is no audio to stream and almost nothing to
 * delay. Several phones can be on at once: each is kept apart, by the id the
 * phone made up for itself, and each is one voice in the score.
 */
export class PhoneMic {
  private readonly phones = new Map<string, { reading: PhoneMicReading; at: number }>()
  private readonly unsubscribe: () => void

  constructor() {
    this.unsubscribe =
      window.utabako.onPhoneMic?.((client, readings) => {
        const last = readings[readings.length - 1]
        if (last) this.phones.set(client, { reading: last, at: performance.now() })
      }) ?? (() => undefined)
  }

  /** The phones currently on, in a steady order so each keeps its colour on screen. */
  private live(): { reading: PhoneMicReading; at: number }[] {
    const now = performance.now()
    for (const [client, phone] of this.phones) if (now - phone.at > ALIVE_MS) this.phones.delete(client)
    return [...this.phones.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, phone]) => phone)
  }

  get active(): boolean {
    return this.live().length > 0
  }

  get level(): number {
    return Math.max(0, ...this.live().map((phone) => phone.reading.level))
  }

  /** The pitch being sung into each phone (null where there is none), one entry per phone. */
  readAll(): (number | null)[] {
    const now = performance.now()
    return this.live().map((phone) => (now - phone.at < FRESH_MS ? phone.reading.midi : null))
  }

  close(): void {
    this.unsubscribe()
  }
}
