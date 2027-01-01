import { lagBetween, LagReadings } from '@shared/captureLag'
import type { SongPlayer } from './player'

/** How much of each sound is compared at a time, in samples: about two thirds of a second. */
const WINDOW = 32_768

/**
 * Measures how late the sound a watch party sends is: the time between the
 * song player putting sound out and the same sound coming back from the
 * window's own pick-up (see src/shared/captureLag.ts for how, and
 * src/shared/stageFeed.ts for who wants to know).
 *
 * Both are listened to inside the song's own audio clock, so the two
 * stretches compared end at the very same instant. The picked-up sound is
 * only listened to here; it is not played again.
 */
export class CaptureLag {
  private readonly played: AnalyserNode
  private readonly back: AnalyserNode
  private readonly source: MediaStreamAudioSourceNode
  private readonly readings = new LagReadings()
  private readonly a = new Float32Array(WINDOW)
  private readonly b = new Float32Array(WINDOW)

  constructor(
    private readonly context: AudioContext,
    private readonly player: SongPlayer,
    /** The window's sound as picked up for the party. */
    readonly track: MediaStreamTrack,
  ) {
    this.played = context.createAnalyser()
    this.back = context.createAnalyser()
    this.played.fftSize = this.back.fftSize = WINDOW
    player.listen(this.played)
    this.source = context.createMediaStreamSource(new MediaStream([track]))
    this.source.connect(this.back)
  }

  /** Take one reading. Worth doing only while the song is playing. */
  measure(): void {
    this.played.getFloatTimeDomainData(this.a)
    this.back.getFloatTimeDomainData(this.b)
    this.readings.add(lagBetween(this.a, this.b, this.context.sampleRate))
  }

  /** The lag in milliseconds, or null until a few readings agree on something. */
  get value(): number | null {
    return this.readings.value
  }

  close(): void {
    this.player.unlisten(this.played)
    this.source.disconnect()
  }
}
