import { timelineIndex, type PlaySegment } from '@shared/coverMix'
import captureUrl from './capture.worklet.js?url&no-inline'

const KEY = 'recordCovers'

/** Whether the singer's voice is recorded while they sing. On unless switched off in Settings. */
export const coversOn = (): boolean => localStorage.getItem(KEY) !== '0'
export function setCoversOn(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0')
}

/** A finished recording: the voice from its first captured sample to its last. */
export interface Take {
  samples: Float32Array
  sampleRate: number
  /** Where in the song's recording the first sample belongs, in seconds. */
  songStart: number
  /** The loudest sample, 0 to 1. */
  peak: number
  /** How long sound was taking to leave the computer, in milliseconds. */
  outputLatencyMs: number
}

/**
 * Records the singer's voice (the microphones only, never the music) onto the
 * song's own timeline.
 *
 * Every batch of sound is written at the place in the song that was playing
 * when it was captured. So a pause leaves no gap, going back and singing a
 * part again replaces the first attempt, and the recording lines up with the
 * music without any bookkeeping afterwards. The sound stays in memory until
 * the song ends; nothing is written anywhere while singing.
 */
export class VoiceRecorder {
  private timeline: Float32Array
  /** The first and one past the last sample written so far. */
  private low = Infinity
  private high = 0
  /** Batches captured before this sample number belong to a run that was started again. */
  private ignoreBefore = 0

  private constructor(
    private readonly context: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly segments: readonly PlaySegment[],
    seconds: number,
  ) {
    this.timeline = new Float32Array(Math.ceil((seconds + 1) * context.sampleRate))
    node.port.onmessage = (event: MessageEvent<{ frame: number; samples: Float32Array }>) => this.write(event.data.frame, event.data.samples)
  }

  /** Start listening. `segments` is the player's log of when it played what; `seconds` is how long the song's recording is. */
  static async start(context: AudioContext, segments: readonly PlaySegment[], seconds: number): Promise<VoiceRecorder> {
    await context.audioWorklet.addModule(captureUrl)
    // No output: it only listens, so nothing of the voice reaches the speakers.
    const node = new AudioWorkletNode(context, 'capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    return new VoiceRecorder(context, node, segments, seconds)
  }

  /** Record this microphone too. It stops being recorded by itself when it is closed. */
  listenTo(source: AudioNode): void {
    source.connect(this.node)
  }

  private write(frame: number, samples: Float32Array): void {
    if (frame < this.ignoreBefore) return
    // Placed 128 samples at a time (the engine's own step), so a pause or a jump partway through a batch is honoured.
    for (let at = 0; at < samples.length; at += 128) {
      const index = timelineIndex(this.segments, frame + at, this.context.sampleRate)
      const count = Math.min(128, samples.length - at)
      if (index < 0 || index + count > this.timeline.length) continue
      this.timeline.set(samples.subarray(at, at + count), index)
      this.low = Math.min(this.low, index)
      this.high = Math.max(this.high, index + count)
    }
  }

  /** The song was started again from the top: forget everything. */
  clear(): void {
    this.timeline.fill(0)
    this.low = Infinity
    this.high = 0
    this.ignoreBefore = Math.round(this.context.currentTime * this.context.sampleRate)
  }

  /** The song was moved back to `seconds`: what was sung from there on will be sung again. */
  rewindTo(seconds: number): void {
    const index = Math.max(0, Math.round(seconds * this.context.sampleRate))
    if (index >= this.high) return
    this.timeline.fill(0, index, this.high)
    this.high = index
    // Sound captured before the jump but not yet delivered belongs to what was just wiped.
    this.ignoreBefore = Math.round(this.context.currentTime * this.context.sampleRate)
    if (this.low >= this.high) {
      this.low = Infinity
      this.high = 0
    }
  }

  /** What has been recorded so far, as a copy; null if nothing has. */
  take(): Take | null {
    if (this.high <= this.low) return null
    const samples = this.timeline.slice(this.low, this.high)
    let peak = 0
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
    return { samples, sampleRate: this.context.sampleRate, songStart: this.low / this.context.sampleRate, peak, outputLatencyMs: (this.context.outputLatency || 0) * 1000 }
  }

  close(): void {
    this.node.port.onmessage = null
    this.node.disconnect()
  }
}
