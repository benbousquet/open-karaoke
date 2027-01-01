/**
 * The viewer's end of a watch party (see src/shared/watchParty.ts).
 *
 * The page was opened from a watch link, so it holds the party's key. With
 * it, this asks the host's computer for a link straight to it, and the
 * picture and sound of the karaoke window arrive down that link. The two are
 * introduced through the same requests the remote already makes; the stream
 * itself never touches the relay.
 *
 * It also works out how far behind the host this viewer is, shows it, and
 * tells the host, so the host can see how close together everyone is.
 */
import {
  bufferDelay,
  cleanIceServers,
  DelayMeter,
  estimatedDelay,
  frameDelay,
  fromHost,
  musicSound,
  REFUSALS,
  WATCH_CHANNEL,
  type BufferReading,
  type DelayReport,
  type Refusal,
  type WatchRequest,
} from '@shared/watchParty'
import { STAGE_CHANNEL } from '@shared/stageFeed'
import { apiPath } from './api'
import { DrawnFeed } from './drawn'

/**
 * `idle`: not asked for yet. `connecting`: being set up. `live`: watching.
 * `lost`: it dropped, and is being set up again. `blocked`: the two networks
 * cannot reach each other directly. `over`, `full`, `removed`: what the host's
 * computer said. `unsupported`: this browser cannot do it.
 */
export type WatchState = 'idle' | 'connecting' | 'live' | 'lost' | 'blocked' | 'over' | 'full' | 'removed' | 'unsupported'

/**
 * `picture`: the host's window, sent as video. `drawn`: only the sound is
 * sent, with the singing screen's numbers beside it, and this page draws the
 * screen itself (an experiment; see src/shared/stageFeed.ts).
 */
export type WatchKind = 'picture' | 'drawn'

export interface WatchView {
  state: WatchState
  kind: WatchKind
  /** For `drawn`: what the host's singing screen is showing, as numbers. */
  feed: DrawnFeed | null
  /** The picture and sound, once they arrive. */
  stream: MediaStream | null
  /** How far behind the host this viewer is, in ms; null until measured. */
  delayMs: number | null
  /** True when the browser could only give a rough figure. */
  approximate: boolean
}

/** What a request to the host's computer came back with. */
export interface Asked {
  ok: boolean
  data: Record<string, unknown>
}
/** Puts one request to the host's computer. `last` marks one sent as the page closes. */
export type Ask = (request: Keyless<WatchRequest>, last?: boolean) => Promise<Asked>
/** A request without its key, which `askWatch` adds to every one. */
type Keyless<Request> = Request extends unknown ? Omit<Request, 'key'> : never

/**
 * An `Ask` for this page: every request carries the party's key, and says which browser it is from.
 * A request sent as the page closes is marked to outlive the page.
 */
export function askWatch(token: string, client: string, key: string, request: typeof fetch = fetch): Ask {
  return async (body, last = false) => {
    const response = await request(apiPath(token, 'watch'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client': client },
      body: JSON.stringify({ ...body, key }),
      keepalive: last,
    })
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: response.ok, data }
  }
}

/** How long this end looks for its own addresses, and then waits for the link to form, in ms. */
const GATHER_WITHIN = 2500
const CONNECT_WITHIN = 15_000
/** A link that stays dropped this long is set up again. */
const DROPPED_FOR = 4000
/** Two tries in a row that were answered but never connected: the networks cannot reach each other. */
const BLOCKED_AFTER = 2
/** How many times in a row the host's computer may fail to answer before the party is taken to be over. */
const GONE_AFTER = 12
/** How often the delay is worked out and sent to the host, in ms. */
const REPORT_EVERY = 2000
/** For a viewer drawing the screen: how often the browser is asked what it is hearing, and the host what time it is, in ms. */
const HEARING_EVERY = 500
const PING_EVERY = 3000

type FrameInfo = { captureTime?: number; expectedDisplayTime?: number }
type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, frame: FrameInfo) => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export class Watcher {
  private view: WatchView = { state: 'idle', kind: 'picture', feed: null, stream: null, delayMs: null, approximate: false }
  private readonly watchers = new Set<() => void>()
  private peer: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  /** Counts connects and leaves, so one that was overtaken while it waited stops. */
  private turn = 0
  private timers: number[] = []
  private unanswered = 0
  private unconnected = 0
  /** Delays measured frame by frame, and the rougher kind worked out from the browser's own figures. */
  private readonly exact = new DelayMeter()
  private readonly rough = new DelayMeter(5)
  private lastBuffer: BufferReading | null = null
  private video: FrameVideo | null = null
  private frameHandle = 0

  constructor(private readonly ask: Ask) {
    if (!Watcher.possible) this.view = { ...this.view, state: 'unsupported' }
  }

  /** Whether this browser can receive such a stream at all. */
  static get possible(): boolean {
    return typeof RTCPeerConnection === 'function'
  }

  /** Be told whenever anything about the view changes. Made for React's `useSyncExternalStore`. */
  subscribe = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher)
    return () => this.watchers.delete(watcher)
  }
  read = (): WatchView => this.view

  private set(change: Partial<WatchView>): void {
    this.view = { ...this.view, ...change }
    for (const watcher of this.watchers) watcher()
  }

  /** Start watching. Call from a tap, so the browser lets the sound play. */
  join(kind: WatchKind = this.view.kind): void {
    if (!Watcher.possible || this.view.state === 'connecting' || this.view.state === 'live') return
    this.unanswered = this.unconnected = 0
    this.set({ kind })
    void this.connect('connecting')
  }

  /** Stop watching, and tell the host's computer so it lets the link go at once. */
  leave(last = false): void {
    const was = this.view.state
    this.turn++
    this.drop()
    if (was === 'connecting' || was === 'live' || was === 'lost') void this.ask({ t: 'bye' }, last).catch(() => undefined)
    if (Watcher.possible) this.set({ state: 'idle', stream: null, feed: null, delayMs: null })
  }

  /** The element showing the picture, so frames can be timed as they are drawn. */
  attach(video: HTMLVideoElement | null): void {
    if (this.video && this.frameHandle) this.video.cancelVideoFrameCallback?.(this.frameHandle)
    this.video = video
    this.frameHandle = 0
    const element = this.video
    if (!element?.requestVideoFrameCallback) return
    const onFrame = (_now: number, frame: FrameInfo): void => {
      if (this.video !== element) return
      this.exact.add(frameDelay(frame))
      this.frameHandle = element.requestVideoFrameCallback!(onFrame)
    }
    this.frameHandle = element.requestVideoFrameCallback(onFrame)
  }

  private later(run: () => void, ms: number): void {
    this.timers.push(window.setTimeout(run, ms))
  }

  private drop(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
    const { peer, channel } = this
    this.peer = this.channel = null
    this.exact.clear()
    this.rough.clear()
    this.lastBuffer = null
    channel?.close()
    peer?.close()
  }

  /** The host's computer said no: which kind of no, as a state. */
  private refused(data: Record<string, unknown>): WatchState | null {
    const why = REFUSALS.find((refusal: Refusal) => refusal === data.refused)
    return why === 'over' || why === 'full' || why === 'removed' ? why : null
  }

  /** This try came to nothing: try again, or say why not. `answered` is whether the host's computer took the offer. */
  private failed(turn: number, answered: boolean): void {
    if (turn !== this.turn) return
    this.drop()
    if (answered) this.unconnected++
    else this.unanswered++
    // Answered, yet no link formed, twice running: no direct path exists between the two networks.
    if (this.unconnected >= BLOCKED_AFTER) return this.set({ state: 'blocked', stream: null, delayMs: null })
    // Not answered for a long while: the host has closed the app, or lost its own connection for good.
    if (this.unanswered >= GONE_AFTER) return this.set({ state: 'over', stream: null, delayMs: null })
    this.set({ state: this.view.state === 'connecting' ? 'connecting' : 'lost', delayMs: null })
    const again = ++this.turn
    this.later(() => again === this.turn && void this.connect(this.view.state === 'connecting' ? 'connecting' : 'lost'), Math.min(1500 * (this.unanswered + this.unconnected), 8000))
  }

  private async connect(showing: 'connecting' | 'lost'): Promise<void> {
    const turn = ++this.turn
    this.drop()
    this.set({ state: showing })
    let answered = false
    try {
      const hello = await this.ask({ t: 'hello' })
      if (turn !== this.turn) return
      if (!hello.ok) {
        const state = this.refused(hello.data)
        return state ? this.set({ state, stream: null, delayMs: null }) : this.failed(turn, false)
      }
      // The host says which servers help the two ends find each other; only STUN and TURN addresses are taken from it.
      const peer = new RTCPeerConnection({ iceServers: cleanIceServers(hello.data.servers) })
      this.peer = peer
      // This end only ever receives.
      const drawn = this.view.kind === 'drawn'
      peer.addTransceiver('audio', { direction: 'recvonly' })
      // Asking for no picture is how the host knows to send the singing screen's numbers instead.
      if (!drawn) peer.addTransceiver('video', { direction: 'recvonly' })
      const channel = peer.createDataChannel(WATCH_CHANNEL)
      this.channel = channel
      if (drawn) this.follow(turn, peer)
      channel.addEventListener('message', (event) => {
        const goodbye = fromHost(event.data)
        if (!goodbye || turn !== this.turn) return
        this.turn++
        this.drop()
        this.set({ state: goodbye.why === 'removed' ? 'removed' : 'over', stream: null, delayMs: null })
      })
      peer.addEventListener('track', (event) => {
        if (turn === this.turn && event.streams[0]) this.set({ stream: event.streams[0] })
      })
      peer.addEventListener('connectionstatechange', () => {
        if (turn !== this.turn) return
        const state = peer.connectionState
        if (state === 'connected') {
          this.unanswered = this.unconnected = 0
          this.set({ state: 'live' })
        } else if (state === 'failed') {
          // It was up and then broke (a network changed): that is a drop, not a blocked path.
          if (this.view.state === 'live' || this.view.state === 'lost') {
            this.set({ state: 'lost' })
            this.failed(turn, false)
          } else this.failed(turn, true)
        } else if (state === 'disconnected') {
          this.set({ state: 'lost' })
          this.later(() => turn === this.turn && peer.connectionState !== 'connected' && this.failed(turn, false), DROPPED_FOR)
        }
      })

      const offer = await peer.createOffer()
      await peer.setLocalDescription({ type: 'offer', sdp: musicSound(offer.sdp ?? '') })
      await gathered(peer)
      if (turn !== this.turn) return
      const reply = await this.ask({ t: 'offer', name: this.name(), sdp: peer.localDescription?.sdp ?? '' })
      if (turn !== this.turn) return
      if (!reply.ok || typeof reply.data.sdp !== 'string') {
        const state = this.refused(reply.data)
        return state ? (this.drop(), this.set({ state, stream: null, delayMs: null })) : this.failed(turn, false)
      }
      answered = true
      await peer.setRemoteDescription({ type: 'answer', sdp: reply.data.sdp })
      this.later(() => turn === this.turn && peer.connectionState !== 'connected' && this.failed(turn, true), CONNECT_WITHIN)
      this.measure(turn, peer)
    } catch {
      this.failed(turn, answered)
    }
  }

  /** Take the singing screen's numbers from the host, and keep finding out which moment of the host's clock is being heard. */
  private follow(turn: number, peer: RTCPeerConnection): void {
    const feed = new DrawnFeed()
    const stage = peer.createDataChannel(STAGE_CHANNEL)
    stage.addEventListener('message', (event) => turn === this.turn && feed.receive(event.data))
    const ask = (): void => {
      if (turn !== this.turn) return
      if (stage.readyState === 'open') {
        try {
          stage.send(feed.ping())
        } catch {
          // the link is going; the next try will say
        }
      }
      this.later(ask, PING_EVERY)
    }
    // A few questions straight away, so the two clocks are compared before the first words are due.
    stage.addEventListener('open', () => {
      for (const wait of [0, 150, 400, 900]) this.later(() => turn === this.turn && stage.readyState === 'open' && stage.send(feed.ping()), wait)
      this.later(ask, PING_EVERY)
    })
    const hear = (): void => {
      if (turn !== this.turn) return
      void feed
        .measure(peer)
        .catch(() => undefined)
        .then(() => turn === this.turn && this.later(hear, HEARING_EVERY))
    }
    this.later(hear, HEARING_EVERY)
    this.set({ feed })
  }

  /** The name this viewer goes by, as the host will see it. Set by whoever made the watcher. */
  name: () => string = () => ''

  /** Every so often: work out the delay, show it, and tell the host. */
  private measure(turn: number, peer: RTCPeerConnection): void {
    const tick = async (): Promise<void> => {
      if (turn !== this.turn) return
      if (peer.connectionState === 'connected') {
        const feed = this.view.feed
        let ms = feed ? feed.clock.delay : this.exact.value
        const approximate = feed ? !feed.clock.isExact : ms == null
        if (ms == null && !feed) ms = await this.roughDelay(peer)
        if (turn !== this.turn) return
        if (ms != null) {
          this.set({ delayMs: ms, approximate })
          if (this.channel?.readyState === 'open') {
            try {
              this.channel.send(JSON.stringify({ t: 'delay', ms, approx: approximate } satisfies DelayReport))
            } catch {
              // the link is going; the next try will say
            }
          }
        }
      }
      this.later(() => void tick(), REPORT_EVERY)
    }
    this.later(() => void tick(), REPORT_EVERY)
  }

  /** For browsers that do not time each frame: the wait in the buffer, plus half the round trip. */
  private async roughDelay(peer: RTCPeerConnection): Promise<number | null> {
    let buffer: BufferReading | null = null
    let roundTrip: number | null = null
    try {
      const stats = await peer.getStats()
      stats.forEach((entry: Record<string, unknown>) => {
        if (entry.type === 'inbound-rtp' && entry.kind === 'video') {
          // Best: the time from a frame's arrival to its being decoded (the buffer and the decoder). Failing that, the buffer alone.
          if (typeof entry.totalProcessingDelay === 'number' && typeof entry.framesDecoded === 'number') buffer = { jitterBufferDelay: entry.totalProcessingDelay, jitterBufferEmittedCount: entry.framesDecoded }
          else if (typeof entry.jitterBufferDelay === 'number' && typeof entry.jitterBufferEmittedCount === 'number') buffer = { jitterBufferDelay: entry.jitterBufferDelay, jitterBufferEmittedCount: entry.jitterBufferEmittedCount }
        }
        if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && typeof entry.currentRoundTripTime === 'number' && (entry.nominated === true || roundTrip == null)) {
          roundTrip = entry.currentRoundTripTime * 1000
        }
      })
    } catch {
      return this.rough.value
    }
    const before = this.lastBuffer
    this.lastBuffer = buffer
    this.rough.add(estimatedDelay(roundTrip, before && buffer ? bufferDelay(before, buffer) : null))
    return this.rough.value
  }
}

/** Resolves once this end has found its own addresses, or has looked for long enough. */
function gathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      peer.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = (): void => void (peer.iceGatheringState === 'complete' && done())
    const timer = window.setTimeout(done, GATHER_WITHIN)
    peer.addEventListener('icegatheringstatechange', check)
  })
}
