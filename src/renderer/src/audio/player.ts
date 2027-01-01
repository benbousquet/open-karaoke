import type { PlaySegment } from '@shared/coverMix'
import { songTimeAt, toSlowed, toSong } from '@shared/tempo'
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
  /** When the music last started, on the audio clock, and the place in the song it started from. */
  private startedWhen = 0
  private startedOffset = 0
  private offset = 0
  /**
   * The speed of the audio in hand, as a share of the song's own (see
   * src/shared/tempo.ts). Practice swaps in a stretched copy to play slower;
   * every time this class gives or takes is still in the song's seconds.
   */
  private tempo = 1
  /** The part of the recording that is played (see `setSpan`): all of it unless told otherwise. */
  private from = 0
  private to = Infinity
  /**
   * The latest stretches of playing, on the audio clock. A recorder reads
   * these to tell where in the song a moment of sound belongs. Their offsets
   * are seconds of the audio in hand, which for slowed music is the stretched
   * copy: a second of recording is then a second of that copy.
   */
  readonly segments: PlaySegment[] = []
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

  /** Let `node` hear what this plays, as it is sent to the speakers (music and guide at their volumes). */
  listen(node: AudioNode): void {
    this.backingGain.connect(node)
    this.guideGain.connect(node)
  }

  unlisten(node: AudioNode): void {
    try {
      this.backingGain.disconnect(node)
      this.guideGain.disconnect(node)
    } catch {
      // already let go (the player was disposed first)
    }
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
  swap(audio: KeyedAudio, tempo = this.tempo): void {
    const wasPlaying = this.playing
    this.pause()
    this.backing = audio.backing
    this.guide = audio.guide
    this.tempo = tempo
    this.offset = Math.min(this.offset, this.end)
    if (wasPlaying) this.play()
  }

  /**
   * Play only part of the recording: the song, without a video's opening or
   * its credits. Times stay those of the whole recording, which is what the
   * lyrics and notes are written in; only where playing starts, stops and may
   * be moved to changes. With no arguments, the whole recording again.
   */
  setSpan(from = 0, to = Infinity): void {
    const wasPlaying = this.playing
    this.pause()
    this.from = Math.max(from, 0)
    this.to = Math.max(to, this.from)
    this.offset = Math.min(Math.max(this.offset, this.start), this.end)
    if (wasPlaying) this.play()
  }

  /** Where playing starts and stops, in seconds of the recording. */
  get start(): number {
    return Math.min(this.from, this.duration)
  }
  get end(): number {
    return Math.min(this.to, this.duration)
  }
  /** How long the played part is. */
  get length(): number {
    return this.end - this.start
  }

  get duration(): number {
    return toSong(this.backing.duration, this.tempo)
  }

  /** The speed of the music as a share of the song's own: 1 unless a slowed copy was swapped in. */
  get rate(): number {
    return this.tempo
  }

  /** Position in the song as it leaves the audio engine, in seconds. */
  get time(): number {
    return this.playing ? Math.min(songTimeAt({ when: this.startedWhen, offset: this.startedOffset }, this.context.currentTime, this.tempo), this.end) : this.offset
  }

  /** Position as the listener hears it, allowing for output delay (Bluetooth, HDMI...). */
  get heardTime(): number {
    return this.time - (this.playing ? toSong(this.context.outputLatency || 0, this.tempo) : 0)
  }

  setBackingVolume(volume: number): void {
    this.backingGain.gain.value = volume
  }

  setGuideVolume(volume: number): void {
    this.guideGain.gain.value = volume
  }

  play(): void {
    if (this.playing || this.offset >= this.end) return
    void this.context.resume()
    const when = this.context.currentTime + 0.05
    const start = (buffer: AudioBuffer, gain: GainNode) => {
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      source.start(when, toSlowed(this.offset, this.tempo), toSlowed(this.end - this.offset, this.tempo))
      return source
    }
    const main = start(this.backing, this.backingGain)
    main.onended = () => {
      if (!this.sources.includes(main)) return // stopped by pause/seek, not by reaching the end
      this.stopSources()
      this.closeSegment()
      this.offset = this.end
      this.playing = false
      this.onEnded?.()
    }
    this.sources = this.guide ? [main, start(this.guide, this.guideGain)] : [main]
    this.startedWhen = when
    this.startedOffset = this.offset
    this.segments.push({ at: when, offset: toSlowed(this.offset, this.tempo), until: Infinity })
    if (this.segments.length > 12) this.segments.shift()
    this.playing = true
  }

  pause(): void {
    if (!this.playing) return
    this.offset = Math.max(this.time, 0)
    this.playing = false
    this.stopSources()
    this.closeSegment()
  }

  seek(seconds: number): void {
    const wasPlaying = this.playing
    this.pause()
    this.offset = Math.min(Math.max(seconds, this.start), this.end)
    if (wasPlaying) this.play()
  }

  dispose(): void {
    this.onEnded = null
    this.playing = false
    this.stopSources()
    this.backingGain.disconnect()
    this.guideGain.disconnect()
  }

  /** The stretch of playing that was going on has stopped. */
  private closeSegment(): void {
    const last = this.segments[this.segments.length - 1]
    if (last && last.until === Infinity) last.until = Math.max(this.context.currentTime, last.at)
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
