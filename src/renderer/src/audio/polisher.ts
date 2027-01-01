import { spaceFor, type PolishSettings } from '@shared/polish'
import { makeImpulse } from '@shared/voiceFx'
import type { PolishReply, PolishRequest } from './polish.worker'

/**
 * Makes the polished version of a cover from its recording.
 *
 * In three steps. The clean-up (noise, tone, "s" sounds, loud and quiet) is
 * arithmetic, done in a worker. The room (reverb, echo) is added by the audio
 * engine, rendering faster than real time with nothing played. The final
 * level is set back in the worker. Nothing leaves this computer, and the
 * recording handed in is never changed.
 *
 * The preview and the saved file are the same samples: what is heard before
 * saving is exactly what is kept.
 */
export class Polisher {
  private readonly worker: Worker
  private readonly waiting = new Map<number, { resolve(reply: PolishReply): void; reject(reason: Error): void }>()
  private asked = 0

  constructor(
    recording: Float32Array,
    private readonly sampleRate: number,
  ) {
    this.worker = new Worker(new URL('./polish.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<PolishReply>) => {
      const reply = event.data
      const waiter = this.waiting.get(reply.id)
      this.waiting.delete(reply.id)
      if (reply.kind === 'failed') waiter?.reject(new Error(reply.reason))
      else waiter?.resolve(reply)
    }
    this.worker.onerror = (event) => {
      for (const waiter of this.waiting.values()) waiter.reject(new Error(event.message || 'The polishing worker stopped.'))
      this.waiting.clear()
    }
    // The worker gets a copy of its own; the caller's stays whole for playing the original.
    const copy = recording.slice()
    this.worker.postMessage({ kind: 'load', samples: copy, sampleRate } satisfies PolishRequest, [copy.buffer])
  }

  private ask(request: PolishRequest & { id: number }, transfer: Transferable[] = []): Promise<PolishReply> {
    return new Promise((resolve, reject) => {
      this.waiting.set(request.id, { resolve, reject })
      this.worker.postMessage(request, transfer)
    })
  }

  /**
   * The polished cover for these settings: one channel when it has no room,
   * two when it has. Always as long as the recording.
   */
  async render(settings: PolishSettings): Promise<Float32Array[]> {
    const dry = await this.ask({ kind: 'dry', id: ++this.asked, settings })
    if (dry.kind !== 'dry') throw new Error('Unexpected reply')
    const channels = await this.addSpace(dry.samples, settings)
    const finished = await this.ask({ kind: 'finish', id: ++this.asked, channels, normalise: settings.normalise }, channels.map((channel) => channel.buffer))
    if (finished.kind !== 'finish') throw new Error('Unexpected reply')
    return finished.channels
  }

  /** Add the reverb and echo the settings ask for. The voice itself passes through unchanged and undelayed. */
  private async addSpace(voice: Float32Array, settings: PolishSettings): Promise<Float32Array[]> {
    const { reverb, echo } = spaceFor(settings)
    if (!reverb && !echo) return [voice]
    const offline = new OfflineAudioContext(2, voice.length, this.sampleRate)
    const buffer = offline.createBuffer(1, voice.length, this.sampleRate)
    buffer.copyToChannel(voice as Float32Array<ArrayBuffer>, 0)
    const source = new AudioBufferSourceNode(offline, { buffer })
    source.connect(offline.destination)
    if (reverb) {
      const impulse = makeImpulse(reverb.shape, this.sampleRate, 2)
      const room = offline.createBuffer(2, impulse[0].length, this.sampleRate)
      impulse.forEach((samples, channel) => room.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
      source
        .connect(new GainNode(offline, { gain: reverb.level }))
        .connect(new ConvolverNode(offline, { buffer: room, disableNormalization: true }))
        .connect(offline.destination)
    }
    if (echo) {
      const delay = new DelayNode(offline, { delayTime: echo.shape.delayMs / 1000, maxDelayTime: 1 })
      const tone = new BiquadFilterNode(offline, { type: 'lowpass', frequency: echo.shape.toneHz, Q: 0.5 })
      source.connect(new GainNode(offline, { gain: echo.level })).connect(delay).connect(tone).connect(offline.destination)
      tone.connect(new GainNode(offline, { gain: echo.shape.feedback })).connect(delay)
    }
    source.start()
    const rendered = await offline.startRendering()
    return [rendered.getChannelData(0), rendered.getChannelData(1)]
  }

  close(): void {
    this.worker.terminate()
    for (const waiter of this.waiting.values()) waiter.reject(new Error('Closed'))
    this.waiting.clear()
  }
}
