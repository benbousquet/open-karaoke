/**
 * The viewer's end of a watch party without the picture (see
 * src/shared/stageFeed.ts): the host sends the sound and, beside it, what its
 * singing screen is showing as numbers. This holds those numbers until the
 * viewer hears the moment each belongs to, and keeps what the drawing code
 * reads: the notes, the score so far, the line each voice has traced.
 *
 * Nothing here draws (see ../components/DrawnStage.tsx for that).
 */
import {
  DrawnScore,
  feedNotes,
  fromFeed,
  Joiner,
  PartyClock,
  playoutClock,
  unpackEvent,
  Waiting,
  type FeedEnd,
  type FeedFrame,
  type FeedPing,
  type FeedResult,
  type FeedSong,
  type FeedState,
} from '@shared/stageFeed'
import type { ScoringChoice } from '@shared/scoring'
import type { TechniqueEvent } from '@shared/techniques'
import type { Melody } from '@shared/types'
import { bufferDelay, type BufferReading } from '@shared/watchParty'
import type { TrailPoint } from '../../renderer/src/stage/PitchLane'

/** This device's clock, in milliseconds, counted the way the browser's own figures about a stream are. */
export const localClock = (): number => performance.timeOrigin + performance.now()

/** How long each voice's line is kept, in seconds of the song (as on the host's screen). */
const TRAIL_SECONDS = 10
/** If the host's frames stop, the song is carried on by the clock for this long at most, in seconds. */
const CARRY_SECONDS = 0.5
/**
 * Two parts of the sound's trip that no figure in this browser counts, in ms.
 * Sending: the host gathers sound into packets of 20 ms, and a little more to hand them over.
 * Picking up: the host takes its own sound on its way to the speakers, which the host measures
 * and says (`FeedLag`); this stands in until it has. (About what one Mac measured.)
 */
const SENDING_MS = 25
const USUAL_PICKUP_MS = 45
/** Where the browser does not say how long its speakers take, this much is allowed for them, in ms. */
const USUAL_SPEAKER_MS = 20

/** What the page is built from (anything that changes what is on it, as opposed to what is drawn each frame). */
export interface DrawnView {
  song: FeedSong | null
  mode: ScoringChoice
  result: FeedResult | null
}

type Timed = FeedState | FeedFrame | FeedResult | FeedEnd

export class DrawnFeed {
  readonly clock = new PartyClock()
  readonly score = new DrawnScore()
  /** The song's notes, in the key being sung. Kept as one object, moved in place, as the drawing code expects. */
  readonly melody: Melody = { notes: [], low: 48, high: 72 }
  trail: TrailPoint[] = []
  voices: (number | null)[] = []
  events: TechniqueEvent[] = []
  vibrato = false
  combo = 0
  level = 0
  start = 0
  length = 0
  /** Counts key changes, so whoever draws the notes knows to measure them again. */
  rekeyed = 0
  /** How many readings have been shown, and how many came too late to be shown on time. */
  shownFrames = 0
  lateFrames = 0
  /** How much has arrived on the channel, in characters (near enough bytes: it is almost all digits). */
  received = 0

  private view: DrawnView = { song: null, mode: 'easy', result: null }
  private readonly watchers = new Set<() => void>()
  private readonly joiner = new Joiner()
  private readonly waiting = new Waiting<Timed>()
  private key = 0
  private lead = 0
  /** How late the host says the sound it sends is; null until it has measured. */
  hostLag: number | null = null
  private last: FeedFrame | null = null
  private lastBuffer: BufferReading | null = null
  private lastSpeakers: BufferReading | null = null

  subscribe = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher)
    return () => this.watchers.delete(watcher)
  }
  read = (): DrawnView => this.view

  private set(change: Partial<DrawnView>): void {
    this.view = { ...this.view, ...change }
    for (const watcher of this.watchers) watcher()
  }

  /** A message from the host's channel. `answer` is told what the host said of its own clock. */
  receive(raw: unknown): void {
    if (typeof raw === 'string') this.received += raw.length
    const whole = this.joiner.take(raw)
    const message = whole == null ? null : fromFeed(whole)
    if (!message) return
    if (message.t === 'pong') return this.clock.ponged(message.c, localClock(), message.h)
    if (message.t === 'lag') return void (this.hostLag = message.ms)
    if (message.t === 'song') {
      // A new song: what is still waiting belongs to the one before.
      this.waiting.clear()
      this.last = null
      this.trail = []
      this.voices = []
      this.events = []
      this.key = 0
      this.melody.notes = feedNotes(message, 0)
      this.score.reset(message.notes.map(() => 0), 'easy')
      return this.set({ song: message, result: null })
    }
    this.waiting.add(message)
  }

  /** How many readings are waiting for their moment. */
  get waitingCount(): number {
    return this.waiting.size
  }

  /** The question to put to the host: "what time is it there?" */
  ping(): string {
    return JSON.stringify({ t: 'ping', c: localClock() } satisfies FeedPing)
  }

  /**
   * Ask the browser what it is hearing, and tell the clock.
   *
   * Best is the browser's own statement of which moment of the host's clock
   * is coming out of the speakers. Until it has one (a few seconds in, and
   * never in some browsers) the wait in the sound's buffer and the round trip
   * to the host give a rougher answer.
   */
  async measure(peer: RTCPeerConnection): Promise<void> {
    let buffer: BufferReading | null = null
    let speakers: BufferReading | null = null
    let roundTrip: number | null = null
    const stats = await peer.getStats()
    stats.forEach((entry: Record<string, unknown>) => {
      if (entry.type === 'inbound-rtp' && entry.kind === 'audio') {
        if (typeof entry.estimatedPlayoutTimestamp === 'number' && entry.estimatedPlayoutTimestamp > 0) {
          const now = localClock()
          const taken = typeof entry.timestamp === 'number' && Math.abs(entry.timestamp - now) < 1000 ? entry.timestamp : now
          this.clock.heard(taken, playoutClock(entry.estimatedPlayoutTimestamp))
        }
        if (typeof entry.jitterBufferDelay === 'number' && typeof entry.jitterBufferEmittedCount === 'number') buffer = { jitterBufferDelay: entry.jitterBufferDelay, jitterBufferEmittedCount: entry.jitterBufferEmittedCount }
      }
      // How long sound waits between leaving that buffer and leaving the speakers (the same kind of figure: a total, and a count).
      if (entry.type === 'media-playout' && typeof entry.totalPlayoutDelay === 'number' && typeof entry.totalSamplesCount === 'number') speakers = { jitterBufferDelay: entry.totalPlayoutDelay, jitterBufferEmittedCount: entry.totalSamplesCount }
      if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && typeof entry.currentRoundTripTime === 'number' && (entry.nominated === true || roundTrip == null)) {
        roundTrip = entry.currentRoundTripTime * 1000
      }
    })
    const before = this.lastBuffer
    this.lastBuffer = buffer
    const waited = before && buffer ? bufferDelay(before, buffer) : null
    const lastSpeakers = this.lastSpeakers
    this.lastSpeakers = speakers
    const played = lastSpeakers && speakers ? bufferDelay(lastSpeakers, speakers) : null
    if (waited != null) this.clock.lagging((this.hostLag ?? USUAL_PICKUP_MS) + SENDING_MS + (roundTrip ?? 0) / 2 + waited + (played ?? USUAL_SPEAKER_MS))
  }

  /**
   * Bring everything up to the moment being heard at `local`, and answer with
   * the song's position to draw, in seconds; null when there is nothing to draw.
   * Call once a frame.
   */
  advance(local: number): number | null {
    const hearing = this.clock.hearing(local)
    // Before the clock has measured anything, readings are shown as they arrive.
    const until = hearing == null ? Infinity : hearing + this.lead
    for (const message of this.waiting.due(until)) this.apply(message, until)
    const frame = this.last
    if (!frame || !this.view.song) return null
    // Between two of the host's frames the song moves on by the clock, so the words glide however often frames come.
    const carried = frame.on && hearing != null ? Math.min(Math.max((until - frame.at) / 1000, 0), CARRY_SECONDS) : 0
    return frame.time + carried
  }

  private apply(message: Timed, until: number): void {
    if (message.t === 'end') {
      this.last = null
      this.trail = []
      return this.set({ song: null, result: null })
    }
    if (message.t === 'result') return this.set({ result: message })
    if (message.t === 'state') {
      const song = this.view.song
      if (!song) return
      if (message.key !== this.key) {
        this.key = message.key
        song.notes.forEach(([, , pitch], index) => (this.melody.notes[index].p = pitch + message.key))
        this.rekeyed++
      }
      this.score.reset(message.shares, message.mode)
      this.events = message.events.map(unpackEvent)
      this.start = message.start
      this.length = message.length
      this.lead = message.lead
      if (message.lag != null) this.hostLag = message.lag
      if (message.mode !== this.view.mode || this.view.result) this.set({ mode: message.mode, result: null })
      return
    }
    // A frame.
    this.shownFrames++
    if (Number.isFinite(until) && until - message.at > 100) this.lateFrames++
    // The song went back (a restart, a jump): what was traced after that point is gone, as on the host's screen.
    if (this.last && message.time < this.last.time - 0.25) this.trail = this.trail.filter((point) => point.time <= message.time)
    this.last = message
    this.score.set(message.n, message.s)
    this.voices = message.v
    this.vibrato = message.vib
    this.combo = message.combo
    this.level = message.level / 100
    if (message.e) for (const event of message.e) this.events.push(unpackEvent(event))
    if (message.on) {
      message.v.forEach((midi, voice) => {
        if (midi != null) this.trail.push({ time: message.time, midi, credit: message.c[voice], voice })
      })
      while (this.trail.length && this.trail[0].time < message.time - TRAIL_SECONDS) this.trail.shift()
    }
  }
}
