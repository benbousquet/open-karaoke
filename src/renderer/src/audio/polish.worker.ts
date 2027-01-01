/// <reference lib="webworker" />
import { finishLevels, polishDry, type PolishSettings } from '@shared/polish'

/**
 * Polishes a cover away from the window's own thread, so the controls stay
 * quick while a whole song is worked through. The arithmetic is all in
 * src/shared/polish.ts; this only carries sound in and out.
 *
 * The recording is handed over once and kept here, with its noise-removed
 * version, so moving a control that is not the noise one takes a fraction of
 * a second.
 */
export type PolishRequest =
  | { kind: 'load'; samples: Float32Array; sampleRate: number }
  | { kind: 'dry'; id: number; settings: PolishSettings }
  | { kind: 'finish'; id: number; channels: Float32Array[]; normalise: boolean }
export type PolishReply = { kind: 'dry'; id: number; samples: Float32Array } | { kind: 'finish'; id: number; channels: Float32Array[] } | { kind: 'failed'; id: number; reason: string }

let recording: Float32Array | null = null
let rate = 48000
let cleaned: { strength: number; samples: Float32Array } | null = null

const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = (event: MessageEvent<PolishRequest>) => {
  const request = event.data
  if (request.kind === 'load') {
    recording = request.samples
    rate = request.sampleRate
    cleaned = null
    return
  }
  try {
    if (request.kind === 'dry') {
      if (!recording) throw new Error('No recording was handed over.')
      const made = polishDry(recording, rate, request.settings, cleaned)
      cleaned = made.cleaned
      scope.postMessage({ kind: 'dry', id: request.id, samples: made.samples } satisfies PolishReply, [made.samples.buffer])
    } else {
      finishLevels(request.channels, rate, request.normalise)
      scope.postMessage({ kind: 'finish', id: request.id, channels: request.channels } satisfies PolishReply, request.channels.map((channel) => channel.buffer))
    }
  } catch (reason) {
    scope.postMessage({ kind: 'failed', id: request.id, reason: String(reason) } satisfies PolishReply)
  }
}
