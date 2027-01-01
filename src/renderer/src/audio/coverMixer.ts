import type { MixPlan } from '@shared/coverMix'
import { encodeWav } from '@shared/wav'

/** The sounds a cover is made of. `music` is null for the voice by itself. */
export interface MixSources {
  voice: AudioBuffer
  music: AudioBuffer | null
}

/** How they are put together: where each goes, and how loud (volumes are plain multipliers, 1 = as recorded). */
export interface MixSettings {
  plan: MixPlan
  voice: number
  music: number
  /** The volume of the whole mix, which keeps it from clipping. */
  master: number
}

interface Graph {
  voice: GainNode
  music: GainNode
  master: GainNode
  stop(): void
}

/**
 * Wire up a cover on any audio context, to start sounding at the context's
 * time `when` from `from` seconds into the mix. The live preview and the
 * saved file are both made by this one function, so what is heard while the
 * volumes are adjusted is what is written.
 */
function build(context: BaseAudioContext, sources: MixSources, settings: MixSettings, from: number, when: number): Graph {
  const { plan } = settings
  const left = Math.max(plan.length - from, 0)
  const voice = context.createGain()
  const music = context.createGain()
  const master = context.createGain()
  const fade = context.createGain()
  voice.gain.value = settings.voice
  music.gain.value = settings.music
  master.gain.value = settings.master
  voice.connect(master)
  music.connect(master)
  master.connect(fade).connect(context.destination)

  // A run that stopped early ends in a fade rather than a cut.
  if (plan.fade > 0) {
    const fadeFrom = plan.length - plan.fade
    fade.gain.setValueAtTime(from <= fadeFrom ? 1 : Math.max(0, 1 - (from - fadeFrom) / plan.fade), when)
    if (from < fadeFrom) fade.gain.setValueAtTime(1, when + fadeFrom - from)
    fade.gain.linearRampToValueAtTime(0, when + left)
  }

  const started: AudioBufferSourceNode[] = []
  const start = (buffer: AudioBuffer, into: GainNode, at: number, offset: number) => {
    // `at` is when this sound comes in, counted from the start of the mix; `offset` is where in its own recording.
    const late = Math.max(from - at, 0)
    if (offset + late >= buffer.duration || at >= plan.length) return
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(into)
    source.start(when + Math.max(at - from, 0), offset + late)
    source.stop(when + left)
    started.push(source)
  }
  start(sources.voice, voice, plan.voiceAt, plan.voiceSkip)
  if (sources.music) start(sources.music, music, 0, plan.musicFrom)

  return {
    voice,
    music,
    master,
    stop: () => {
      for (const source of started) {
        try {
          source.stop()
        } catch {
          // already stopped
        }
        source.disconnect()
      }
      fade.disconnect()
    },
  }
}

/** Make the finished cover as a WAV file: two channels with music; the voice alone keeps its own (one as recorded, two once polished with a room). */
export async function renderMix(sources: MixSources, settings: MixSettings): Promise<ArrayBuffer> {
  const rate = sources.voice.sampleRate
  const channels = sources.music ? 2 : Math.min(2, sources.voice.numberOfChannels)
  const offline = new OfflineAudioContext(channels, Math.max(1, Math.ceil(settings.plan.length * rate)), rate)
  build(offline, sources, settings, 0, 0)
  const rendered = await offline.startRendering()
  return encodeWav(Array.from({ length: channels }, (_, channel) => rendered.getChannelData(channel)), rate)
}

/**
 * Plays a cover through the speakers while its volumes are being chosen.
 * Changing a volume is heard at once; changing the layout (with or without
 * music, the timing) starts the sound again from the same place.
 */
export class MixPreview {
  private graph: Graph | null = null
  private startedAt = 0
  private offset = 0
  private timer = 0
  playing = false
  /** Called when the preview reaches the end by itself. */
  onEnded: (() => void) | null = null

  constructor(
    private readonly context: AudioContext,
    private sources: MixSources,
    private settings: MixSettings,
  ) {}

  get length(): number {
    return this.settings.plan.length
  }

  /** Where the preview has got to, in seconds. */
  get position(): number {
    return this.playing ? Math.min(this.context.currentTime - this.startedAt, this.length) : this.offset
  }

  play(): void {
    if (this.playing) return
    if (this.offset >= this.length - 0.05) this.offset = 0
    void this.context.resume()
    const when = this.context.currentTime + 0.05
    this.graph = build(this.context, this.sources, this.settings, this.offset, when)
    this.startedAt = when - this.offset
    this.playing = true
    this.timer = window.setTimeout(
      () => {
        this.halt()
        this.offset = 0
        this.onEnded?.()
      },
      (this.length - this.offset + 0.1) * 1000,
    )
  }

  private halt(): void {
    clearTimeout(this.timer)
    this.graph?.stop()
    this.graph = null
    this.playing = false
  }

  pause(): void {
    if (!this.playing) return
    this.offset = Math.max(this.position, 0)
    this.halt()
  }

  seek(seconds: number): void {
    const wasPlaying = this.playing
    this.pause()
    this.offset = Math.min(Math.max(seconds, 0), this.length)
    if (wasPlaying) this.play()
  }

  /** Use other volumes, another layout, or other sounds. */
  update(settings: MixSettings, sources: MixSources = this.sources): void {
    const same = sources === this.sources && JSON.stringify(settings.plan) === JSON.stringify(this.settings.plan)
    this.settings = settings
    this.sources = sources
    if (same) {
      if (!this.graph) return
      this.graph.voice.gain.value = settings.voice
      this.graph.music.gain.value = settings.music
      this.graph.master.gain.value = settings.master
      return
    }
    const wasPlaying = this.playing
    this.pause()
    this.offset = Math.min(this.offset, settings.plan.length)
    if (wasPlaying) this.play()
  }

  close(): void {
    this.onEnded = null
    this.halt()
  }
}

/** Decode a sound file's bytes, as they come from the main process or the local server. */
export async function decodeBytes(context: BaseAudioContext, bytes: Uint8Array): Promise<AudioBuffer> {
  // Decoding takes the buffer for itself, so it is given a copy of exactly these bytes.
  return context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
}

export async function decodeUrl(context: BaseAudioContext, url: string): Promise<AudioBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load audio (${response.status})`)
  return context.decodeAudioData(await response.arrayBuffer())
}

/** The channels of a decoded sound, as plain arrays of samples. */
export const channelsOf = (buffer: AudioBuffer): Float32Array[] => Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel))
