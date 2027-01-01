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
  /** Counts starts and stops, so a start can tell it has been overtaken. */
  private turn = 0
  private starting = false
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

  /**
   * Start listening. False if the singer (or the browser) said no, or if it
   * was stopped again before it had finished starting.
   *
   * Starting takes a moment (the phone asks permission), and a tap can land
   * in that moment. So every start and stop takes the next `turn`: a start
   * that finds the turn has moved on while it waited gives back what it had
   * opened and does nothing more. The phone is never left listening with
   * nothing on screen to stop it.
   */
  async start(): Promise<boolean> {
    if (this.on || this.starting) return this.on
    this.starting = true
    const turn = ++this.turn
    let stream: MediaStream | null = null
    let context: AudioContext | null = null
    let lock: { release(): Promise<void> } | null = null
    /** Give back everything this start opened. */
    const undo = (): false => {
      stream?.getTracks().forEach((track) => track.stop())
      void context?.close().catch(() => undefined)
      void lock?.release?.().catch(() => undefined)
      return false
    }
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      } catch {
        return false
      }
      if (turn !== this.turn) return undo()
      context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      context.createMediaStreamSource(stream).connect(analyser)
      // Keep the screen from sleeping, where the browser can.
      const wakeLock = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock
      lock = (await wakeLock?.request('screen').catch(() => null)) ?? null
      if (turn !== this.turn) return undo()

      const raw = new Float32Array(2048)
      const halved = new Float32Array(1024)
      const rate = context.sampleRate / 2
      let tick = 0
      this.stream = stream
      this.context = context
      this.lock = lock
      this.on = true
      this.timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(raw)
        const peak = halve(raw, halved)
        const hz = detectPitch(halved, rate)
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
    } finally {
      if (turn === this.turn) this.starting = false
    }
  }

  /** Stop listening, and call off a start that is still under way. */
  async stop(): Promise<void> {
    this.turn++
    this.starting = false
    this.on = false
    clearInterval(this.timer)
    this.unsent = []
    const { stream, context, lock } = this
    this.stream = this.context = this.lock = null
    stream?.getTracks().forEach((track) => track.stop())
    void lock?.release?.().catch(() => undefined)
    await context?.close().catch(() => undefined)
  }
}
