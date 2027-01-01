import { hzToMidi } from '@shared/pitch'
import { measureSound, type VoiceSound } from '@shared/voice'
import { openMicStream } from './micDevice'
import { detectPitch, halve } from './yin'

const MIN_CLARITY = 0.8

/** The singer's microphone, read as a pitch. */
export class Microphone {
  private readonly raw = new Float32Array(4096)
  private readonly half = new Float32Array(2048)
  private readonly recent: number[] = []
  /** Loudness of the last reading, 0-1. Drives the input meter. */
  level = 0
  /** Loudness and tone of the last reading that had a pitch; null otherwise. */
  sound: VoiceSound | null = null

  private constructor(
    private readonly stream: MediaStream,
    private readonly analyser: AnalyserNode,
    private readonly sampleRate: number,
    /** The microphone's sound as it comes in, for anything else that wants to listen (the cover recorder). */
    readonly source: AudioNode,
  ) {}

  /** Open one of the Mac's microphones; '' is whichever the system is using. */
  static async open(context: AudioContext, deviceId = ''): Promise<Microphone> {
    // Phone-call clean-up (echo cancelling, noise removal, auto gain) mangles
    // sustained notes, so ask for the raw signal.
    const stream = await openMicStream(deviceId)
    const analyser = context.createAnalyser()
    analyser.fftSize = 4096
    const source = context.createMediaStreamSource(stream)
    source.connect(analyser)
    // Deliberately not connected to the speakers: no feedback squeal.
    return new Microphone(stream, analyser, context.sampleRate, source)
  }

  /** How long this microphone takes to hand its sound over, in seconds, where the system says. */
  get latency(): number | undefined {
    const settings = this.stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined
    return settings?.latency
  }

  /** The pitch being sung right now as a MIDI number, or null. */
  read(): number | null {
    this.analyser.getFloatTimeDomainData(this.raw)
    let peak = 0
    for (let i = this.raw.length - 1024; i < this.raw.length; i++) peak = Math.max(peak, Math.abs(this.raw[i]))
    this.level = Math.min(1, peak * 3)

    const reading = detectPitch(halve(this.raw, this.half), this.sampleRate / 2)
    if (!reading || reading.clarity < MIN_CLARITY) {
      this.recent.length = 0
      this.sound = null
      return null
    }
    this.sound = { ...measureSound(this.half, this.sampleRate / 2), clarity: reading.clarity }
    // Median of the last three readings removes one-frame octave glitches.
    this.recent.push(hzToMidi(reading.hz))
    if (this.recent.length > 3) this.recent.shift()
    return [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1]
  }

  close(): void {
    this.stream.getTracks().forEach((track) => track.stop())
    this.source.disconnect()
    this.analyser.disconnect()
  }
}
