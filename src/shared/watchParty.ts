/**
 * A watch party: friends in other homes open a link in a browser and see and
 * hear what the computer's karaoke window shows, live.
 *
 * The picture and sound go by WebRTC straight from the app's window to each
 * viewer's browser. Open Karaoke's relay only introduces the two: the viewer
 * posts an "offer" to `/api/<code>/watch` (a request the relay already knows
 * how to carry, as data), and the computer's "answer" comes back the same way.
 * After that nothing of the party passes through the relay at all.
 *
 * The link is the remote's own address with a key on the end:
 * `https://<relay>/r/<code>#watch=<key>`. The key is made when the host starts
 * a party and forgotten when they end it, so a link from an earlier party
 * opens nothing. It sits after the `#`, which a browser never sends to a
 * server; the page passes it to the computer inside the request instead.
 *
 * This file is shared by the app (which checks requests and keeps the list of
 * viewers), the app's window (the sending end) and the remote's page (the
 * watching end). Everything in it is plain arithmetic and checking.
 */

/** How many viewers one party takes. Each one is a separate copy of the picture, encoded and sent by the host. */
export const MAX_VIEWERS = 8
/** The longest offer or answer passed along, in characters. (The relay carries a request of up to 32 KB.) */
export const MAX_WATCH_DESCRIPTION = 24_000
/** The name of the channel each link carries beside the picture, for short messages between the two ends. */
export const WATCH_CHANNEL = 'party'
/** The longest message on that channel, in characters. */
export const MAX_WATCH_MESSAGE = 512
/** The size and smoothness the picture is sent at, at most. */
export const WATCH_WIDTH = 1280
export const WATCH_HEIGHT = 720
export const WATCH_FRAMES = 30
/** The most the picture and the sound may use, in bits a second, for each viewer. */
export const WATCH_VIDEO_BITS = 3_500_000
export const WATCH_AUDIO_BITS = 128_000

/**
 * How much of the microphones a party adds to the app's own sound, when the
 * host has asked for the singers' voices: all of them, unless the app is
 * already playing the voices itself (hearing yourself, in Settings). Then the
 * app's sound carries them, effects and all, and adding the microphones again
 * would send every voice twice, a moment apart.
 */
export const micShare = (appPlaysVoices: boolean): number => (appPlaysVoices ? 0 : 1)

/**
 * Whether the app may play the singers' voices through the speakers (hearing
 * yourself) given the party. A party sends viewers everything the app plays,
 * so while one is on the host's choice about microphones decides: voices that
 * were not to be sent are not played either. Otherwise switching on "hear
 * yourself" would quietly send the room's voices to everyone watching.
 */
export const partyAllowsMonitor = (partyOn: boolean, voicesIncluded: boolean): boolean => !partyOn || voicesIncluded

// ---------------------------------------------------------------- the link

/** A party's key: sixteen random bytes, written in letters that are safe in an address. */
export const WATCH_KEY = /^[A-Za-z0-9_-]{16,64}$/

/** The link to send to friends: the remote's address, and the party's key after the `#`. */
export const watchLink = (remoteUrl: string, key: string): string => `${remoteUrl}#watch=${key}`

/** The key in a page's address (`location.hash`), or null if it was not opened from a watch link. */
export function watchKeyFrom(hash: string): string | null {
  const key = /^#watch=([^&#]*)$/.exec(hash)?.[1] ?? ''
  return WATCH_KEY.test(key) ? key : null
}

// ---------------------------------------------------------------- servers that help two ends find each other

/** A server a browser may ask the way: STUN tells a device its own address; TURN carries the stream when no direct path exists. */
export interface IceServer {
  urls: string[]
  username?: string
  credential?: string
}

/**
 * What is used when nothing else is configured: Cloudflare's public STUN
 * server, which only tells each end its own internet address. There is no
 * TURN server, so about one home network in five cannot be reached; see
 * `watchServers()` in src/main/index.ts for where one would be added.
 */
export const DEFAULT_ICE_SERVERS: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }]

const ICE_URL = /^(stun|stuns|turn|turns):[A-Za-z0-9.\-[\]:]{1,200}(\?transport=(udp|tcp))?$/

/**
 * A list of servers from somewhere outside (a setting, or the computer's
 * answer as a viewer's page reads it), made safe: only STUN and TURN
 * addresses, only short text, and only a few of them.
 */
export function cleanIceServers(value: unknown): IceServer[] {
  if (!Array.isArray(value)) return []
  const servers: IceServer[] = []
  for (const entry of value.slice(0, 8)) {
    const { urls, username, credential } = (entry ?? {}) as Record<string, unknown>
    const list = (Array.isArray(urls) ? urls : [urls]).filter((url): url is string => typeof url === 'string' && ICE_URL.test(url)).slice(0, 4)
    if (list.length === 0) continue
    const server: IceServer = { urls: list }
    if (typeof username === 'string' && username.length <= 256) server.username = username
    if (typeof credential === 'string' && credential.length <= 256) server.credential = credential
    servers.push(server)
    if (servers.length === 4) break
  }
  return servers
}

/** Whether any of the servers can carry the stream itself (TURN), for when no direct path exists. */
export const hasTurn = (servers: IceServer[]): boolean => servers.some((server) => server.urls.some((url) => /^turns?:/.test(url)))

/** What the app tells its window about the party. */
export interface WatchInfo {
  /** Whether a party is on. */
  on: boolean
  /** The link to send, while one is. */
  url: string | null
  /** The app's line to the relay, over which viewers are introduced. */
  relay: 'off' | 'connecting' | 'on'
  /** The servers both ends use to find each other. */
  servers: IceServer[]
}

/** What the window says to an offer: its side of the link, or why not. */
export type WatchReply = { sdp: string } | { refused: Refusal }

// ---------------------------------------------------------------- what a viewer asks

/** A viewer's page to the computer, as the body of `POST /api/<code>/watch`. */
export type WatchRequest =
  /** "Is this party on?" Answered with the servers to use. */
  | { t: 'hello'; key: string }
  /** "Here is how to reach me." Answered with the computer's side of the same. */
  | { t: 'offer'; key: string; name: string; sdp: string }
  /** "I am leaving": the computer lets the link go at once instead of noticing later. */
  | { t: 'bye'; key: string }

/** Why a viewer was turned away. */
export type Refusal =
  /** No party is on, or the link is from an earlier one. */
  | 'over'
  /** The party has all the viewers it takes. */
  | 'full'
  /** The host removed this viewer. */
  | 'removed'
  /** The computer could not answer just now. */
  | 'busy'
export const REFUSALS: readonly Refusal[] = ['over', 'full', 'removed', 'busy']

/** The status each refusal travels as. The body says which it is: `{ refused }`. */
export const REFUSAL_STATUS: Record<Refusal, number> = { over: 410, full: 503, removed: 403, busy: 503 }

/** What the computer answers. */
export interface WatchHello {
  servers: IceServer[]
}
export interface WatchAnswer {
  sdp: string
}

/** A viewer's name as the host will see it: short, and with nothing but ordinary characters. */
export function viewerName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return [...value].filter((char) => char >= ' ' && char !== '\u007f').join('').trim().slice(0, 24)
}

/** The body of a watch request, checked; null for anything else. */
export function watchRequest(body: unknown): WatchRequest | null {
  const { t, key, name, sdp } = (body ?? {}) as Record<string, unknown>
  if (typeof key !== 'string' || !WATCH_KEY.test(key)) return null
  if (t === 'hello' || t === 'bye') return { t, key }
  if (t === 'offer' && isWatchOffer(sdp)) return { t, key, name: viewerName(name), sdp }
  return null
}

const lines = (sdp: string): string[] => sdp.split(/\r?\n/)

/**
 * Whether a session description is a plausible offer to watch: it asks for a
 * picture or sound, and offers to send none of its own. (A viewer only ever
 * receives; its page has no reason to send the computer pictures or sound,
 * and the computer would have to decode them.)
 */
export function isWatchOffer(sdp: unknown): sdp is string {
  if (typeof sdp !== 'string' || sdp.length > MAX_WATCH_DESCRIPTION || !sdp.startsWith('v=0')) return false
  const all = lines(sdp)
  if (all.some((line) => line === 'a=sendrecv' || line === 'a=sendonly')) return false
  // Each picture or sound section has to say so itself: one that says nothing means "both ways".
  const sections: string[][] = []
  for (const line of all) {
    if (line.startsWith('m=')) sections.push([line])
    else sections.at(-1)?.push(line)
  }
  const media = sections.filter(([first]) => /^m=(audio|video) /.test(first ?? ''))
  if (!media.every((section) => section.includes('a=recvonly') || section.includes('a=inactive'))) return false
  return media.some((section) => section.includes('a=recvonly'))
}

/**
 * A description with its sound set up for music rather than speech.
 *
 * Left alone, a browser sends sound as one channel at a rate chosen for
 * talking. Both ends say here that they would like two channels and a rate
 * that does a song justice.
 */
export function musicSound(sdp: string): string {
  const all = lines(sdp)
  const opus = new Set(all.map((line) => /^a=rtpmap:(\d+) opus\//i.exec(line)?.[1]).filter((type): type is string => Boolean(type)))
  return all
    .map((line) => {
      const type = /^a=fmtp:(\d+) /.exec(line)?.[1]
      if (!type || !opus.has(type)) return line
      const wanted = [`stereo=1`, `sprop-stereo=1`, `maxaveragebitrate=${WATCH_AUDIO_BITS}`]
      const missing = wanted.filter((setting) => !line.includes(`${setting.split('=')[0]}=`))
      return missing.length ? `${line};${missing.join(';')}` : line
    })
    .join('\r\n')
}

// ---------------------------------------------------------------- who is watching

/**
 * `connecting`: answered, and the link is forming. `watching`: the picture is
 * going out. `lost`: the link dropped; the viewer's page will ask again.
 */
export type ViewerState = 'connecting' | 'watching' | 'lost'

/** One viewer, as the host's list shows it. */
export interface Viewer {
  /** The id the viewer's browser made up for itself. */
  id: string
  name: string
  state: ViewerState
  /** How far behind the host this viewer sees and hears, in milliseconds, as its own page measured it. Null until it says. */
  delayMs: number | null
  /** True when the page could only estimate the delay. */
  approximate: boolean
  /** True for a viewer who is sent the sound and the singing screen's numbers, and draws the screen itself (src/shared/stageFeed.ts). */
  drawn?: boolean
}

/**
 * Why a viewer asking to join is turned away, or null if they may come in.
 * A viewer who is already on the list takes their own place again, so a
 * reconnect is never refused for the party being full.
 */
export function refusalFor(viewers: readonly Viewer[], removed: ReadonlySet<string>, id: string, most = MAX_VIEWERS): Refusal | null {
  if (!id) return 'busy'
  if (removed.has(id)) return 'removed'
  if (viewers.some((viewer) => viewer.id === id)) return null
  return viewers.length >= most ? 'full' : null
}

/** The list with a viewer added, or put in place of their earlier entry. */
export function withViewer(viewers: readonly Viewer[], viewer: Viewer): Viewer[] {
  return viewers.some((other) => other.id === viewer.id) ? viewers.map((other) => (other.id === viewer.id ? viewer : other)) : [...viewers, viewer]
}

/** The list with something about one viewer changed. */
export function changeViewer(viewers: readonly Viewer[], id: string, change: Partial<Omit<Viewer, 'id'>>): Viewer[] {
  return viewers.map((viewer) => (viewer.id === id ? { ...viewer, ...change } : viewer))
}

/** The list without a viewer. */
export const withoutViewer = (viewers: readonly Viewer[], id: string): Viewer[] => viewers.filter((viewer) => viewer.id !== id)

// ---------------------------------------------------------------- short messages beside the picture

/** A viewer's page to the computer: how late it is running. */
export interface DelayReport {
  t: 'delay'
  ms: number
  approx: boolean
}

/** The computer to a viewer's page: the party is over for you, and why. */
export interface Goodbye {
  t: 'bye'
  why: 'ended' | 'removed'
}

const parsed = (raw: unknown): Record<string, unknown> | null => {
  if (typeof raw !== 'string' || raw.length > MAX_WATCH_MESSAGE) return null
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** A message from a viewer's page, checked; null for anything else. */
export function fromViewer(raw: unknown): DelayReport | null {
  const message = parsed(raw)
  if (message?.t !== 'delay' || typeof message.ms !== 'number' || !Number.isFinite(message.ms)) return null
  return { t: 'delay', ms: Math.round(Math.min(Math.max(message.ms, 0), MAX_DELAY_MS)), approx: message.approx === true }
}

/** A message from the computer, checked; null for anything else. */
export function fromHost(raw: unknown): Goodbye | null {
  const message = parsed(raw)
  return message?.t === 'bye' ? { t: 'bye', why: message.why === 'removed' ? 'removed' : 'ended' } : null
}

// ---------------------------------------------------------------- how late a viewer is

/** A delay longer than this is not a measurement; something else is wrong. */
export const MAX_DELAY_MS = 10_000

/**
 * The delay of one frame of the picture, in milliseconds: from when the
 * host's window drew it to when this viewer's screen shows it.
 *
 * The browser works out when each frame was captured at the far end, in this
 * device's own clock (it compares the two clocks using the timing reports the
 * stream carries), and says when the frame will be on screen. The difference
 * is the whole trip: capture, encoding, the network, the wait in the buffer
 * that smooths it out, and drawing.
 */
export function frameDelay(frame: { captureTime?: number; expectedDisplayTime?: number }): number | null {
  const { captureTime, expectedDisplayTime } = frame
  if (typeof captureTime !== 'number' || typeof expectedDisplayTime !== 'number') return null
  const delay = expectedDisplayTime - captureTime
  return Number.isFinite(delay) && delay >= 0 && delay <= MAX_DELAY_MS ? delay : null
}

/** What a browser reports about the buffer that smooths a stream out: the total time frames have waited in it, in seconds, and how many frames. */
export interface BufferReading {
  jitterBufferDelay: number
  jitterBufferEmittedCount: number
}

/** The average wait in the buffer between two readings, in milliseconds; null if nothing was played between them. */
export function bufferDelay(before: BufferReading, after: BufferReading): number | null {
  const played = after.jitterBufferEmittedCount - before.jitterBufferEmittedCount
  const waited = after.jitterBufferDelay - before.jitterBufferDelay
  if (!(played > 0) || !(waited >= 0)) return null
  return (waited / played) * 1000
}

/**
 * A rougher figure for browsers that do not say when a frame was captured:
 * half the round trip to the host, plus the wait in the buffer. It leaves out
 * the time the host takes to capture and encode, so it reads a little low.
 */
export function estimatedDelay(roundTripMs: number | null, bufferMs: number | null): number | null {
  if (roundTripMs == null && bufferMs == null) return null
  const delay = (roundTripMs ?? 0) / 2 + (bufferMs ?? 0)
  return Number.isFinite(delay) && delay >= 0 && delay <= MAX_DELAY_MS ? delay : null
}

/**
 * A steady reading from jumpy measurements: the middle one of the latest few.
 * One frame held up in the network does not move it; a real change does,
 * within a second or two.
 */
export class DelayMeter {
  private readonly samples: number[] = []

  constructor(private readonly keep = 45) {}

  add(ms: number | null): void {
    if (ms == null || !Number.isFinite(ms)) return
    this.samples.push(ms)
    if (this.samples.length > this.keep) this.samples.shift()
  }

  clear(): void {
    this.samples.length = 0
  }

  /** The delay in whole milliseconds, or null before anything has been measured. */
  get value(): number | null {
    if (this.samples.length === 0) return null
    const sorted = [...this.samples].sort((a, b) => a - b)
    const middle = sorted.length >> 1
    return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2)
  }
}

/**
 * How far apart the viewers are from each other, in milliseconds: the
 * difference between the one who sees a moment first and the one who sees it
 * last. Null until two of them have said how late they are.
 */
export function spread(viewers: readonly Pick<Viewer, 'delayMs'>[]): number | null {
  const delays = viewers.map((viewer) => viewer.delayMs).filter((delay): delay is number => delay != null)
  return delays.length < 2 ? null : Math.max(...delays) - Math.min(...delays)
}
