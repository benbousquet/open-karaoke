import type { LoadedSong } from '@shared/types'

async function fetchAudio(context: AudioContext, url: string): Promise<AudioBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load audio (${response.status})`)
  return context.decodeAudioData(await response.arrayBuffer())
}

/** A song's two tracks, decoded and ready to play. */
export interface KeyedAudio {
  backing: AudioBuffer
  guide: AudioBuffer | null
}

/**
 * Plays the backing track and the guide vocal in lockstep.
 *
 * Both are decoded fully into memory and started on the same audio-clock
 * tick, so they can never drift apart. The audio clock is also the single
 * source of truth for "where are we in the song": lyrics, note bars, video
 * and scoring all read `time`.
 */
export class SongPlayer {
  private readonly backingGain: GainNode
  private readonly guideGain: GainNode
  private sources: AudioBufferSourceNode[] = []
  private startedAt = 0
  private offset = 0
  playing = false
  onEnded: (() => void) | null = null

  private constructor(
    private readonly context: AudioContext,
    private backing: AudioBuffer,
    private guide: AudioBuffer | null,
  ) {
    this.backingGain = context.createGain()
    this.guideGain = context.createGain()
    this.backingGain.connect(context.destination)
    this.guideGain.connect(context.destination)
  }

  static async load(context: AudioContext, media: LoadedSong['media']): Promise<SongPlayer> {
    if (!media.instrumental) throw new Error('This song file has no backing track.')
    const [backing, guide] = await Promise.all([
      fetchAudio(context, media.instrumental),
      media.vocals ? fetchAudio(context, media.vocals).catch(() => null) : null,
    ])
    return new SongPlayer(context, backing, guide)
  }

  /**
   * Fetch and decode the song's audio in another key. Nothing that is playing
   * is touched, so the music carries on in the old key meanwhile.
   */
  async fetchKeyed(media: { instrumental: string; vocals?: string }): Promise<KeyedAudio> {
    const [backing, guide] = await Promise.all([
      fetchAudio(this.context, media.instrumental),
      media.vocals ? fetchAudio(this.context, media.vocals).catch(() => null) : null,
    ])
    return { backing, guide }
  }

  /**
   * Swap in audio from `fetchKeyed`, staying at the same place in the song.
   * A song that was playing goes on playing, after a gap too short to notice.
   */
  swap(audio: KeyedAudio): void {
    const wasPlaying = this.playing
    this.pause()
    this.backing = audio.backing
    this.guide = audio.guide
    this.offset = Math.min(this.offset, audio.backing.duration)
    if (wasPlaying) this.play()
  }

  get duration(): number {
    return this.backing.duration
  }

  /** Position in the song as it leaves the audio engine, in seconds. */
  get time(): number {
    return this.playing ? Math.min(this.context.currentTime - this.startedAt, this.duration) : this.offset
  }

  /** Position as the listener hears it, allowing for output delay (Bluetooth, HDMI...). */
  get heardTime(): number {
    return this.time - (this.playing ? this.context.outputLatency || 0 : 0)
  }

  setBackingVolume(volume: number): void {
    this.backingGain.gain.value = volume
  }

  setGuideVolume(volume: number): void {
    this.guideGain.gain.value = volume
  }

  play(): void {
    if (this.playing || this.offset >= this.duration) return
    void this.context.resume()
    const when = this.context.currentTime + 0.05
    const start = (buffer: AudioBuffer, gain: GainNode) => {
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      source.start(when, this.offset)
      return source
    }
    const main = start(this.backing, this.backingGain)
    main.onended = () => {
      if (!this.sources.includes(main)) return // stopped by pause/seek, not by reaching the end
      this.stopSources()
      this.offset = this.duration
      this.playing = false
      this.onEnded?.()
    }
    this.sources = this.guide ? [main, start(this.guide, this.guideGain)] : [main]
    this.startedAt = when - this.offset
    this.playing = true
  }

  pause(): void {
    if (!this.playing) return
    this.offset = Math.max(this.time, 0)
    this.playing = false
    this.stopSources()
  }

  seek(seconds: number): void {
    const wasPlaying = this.playing
    this.pause()
    this.offset = Math.min(Math.max(seconds, 0), this.duration)
    if (wasPlaying) this.play()
  }

  dispose(): void {
    this.onEnded = null
    this.playing = false
    this.stopSources()
    this.backingGain.disconnect()
    this.guideGain.disconnect()
  }

  private stopSources(): void {
    const stopping = this.sources
    this.sources = []
    for (const source of stopping) {
      try {
        source.stop()
      } catch {
        // already stopped
      }
      source.disconnect()
    }
  }
}
