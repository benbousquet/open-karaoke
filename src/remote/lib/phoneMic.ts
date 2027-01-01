/**
 * This phone as the microphone.
 *
 * The phone listens, works out the pitch itself about 30 times a second, and
 * sends only numbers to the computer: no sound leaves the phone. It keeps
 * going while other screens of the remote are open, so it lives outside them.
 */
import { hzToMidi } from '@shared/pitch'
import type { PhoneMicReading } from '@shared/types'
import { detectPitch, halve } from './pitch'

type WakeLock = { request(type: 'screen'): Promise<{ release(): Promise<void> }> }

export class PhoneMic {
  /** Whether the phone is listening now. */
  on = false
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private timer = 0
  private unsent: PhoneMicReading[] = []
  private lock: { release(): Promise<void> } | null = null
  private readonly hearers = new Set<(reading: PhoneMicReading) => void>()

  /** `post` sends a handful of readings to the computer. */
  constructor(private readonly post: (readings: PhoneMicReading[]) => void) {}

  /** Whether this page may use the microphone at all: browsers only lend it to a secure page. */
  static get allowed(): boolean {
    return Boolean(window.isSecureContext && navigator.mediaDevices)
  }

  /** Be told each reading as it is made (for the level meter on the Microphone screen). */
  hear(hearer: (reading: PhoneMicReading) => void): () => void {
    this.hearers.add(hearer)
    return () => this.hearers.delete(hearer)
  }

  /** Start listening. False if the singer (or the browser) said no. */
  async start(): Promise<boolean> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    } catch {
      return false
    }
    const context = (this.context = new AudioContext())
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    context.createMediaStreamSource(this.stream).connect(analyser)
    const raw = new Float32Array(2048)
    const halved = new Float32Array(1024)
    let tick = 0
    this.on = true
    // Keep the screen from sleeping, where the browser can.
    const wakeLock = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock
    this.lock = (await wakeLock?.request('screen').catch(() => null)) ?? null
    this.timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(raw)
      const peak = halve(raw, halved)
      const hz = detectPitch(halved, context.sampleRate / 2)
      const reading: PhoneMicReading = { midi: hz ? hzToMidi(hz) : null, level: Math.min(1, peak * 3) }
      this.unsent.push(reading)
      for (const hearer of this.hearers) hearer(reading)
      // Two readings to a message: about fifteen messages a second.
      if (++tick % 2 === 0) {
        const readings = this.unsent
        this.unsent = []
        this.post(readings)
      }
    }, 33)
    return true
  }

  async stop(): Promise<void> {
    clearInterval(this.timer)
    this.stream?.getTracks().forEach((track) => track.stop())
    await this.context?.close()
    void this.lock?.release?.()
    this.on = false
  }
}
