/**
 * A watch party without the picture: the singing screen, sent as numbers.
 *
 * An experiment beside the ordinary watch party (src/shared/watchParty.ts).
 * There the host's window is filmed and sent as video. Here the viewer's
 * browser is sent the sound as before, and beside it what the singing screen
 * is made of: the song's notes and words once, then a short reading for every
 * frame the host draws (where the song is, what each voice is singing, how
 * much of the note has been earned). The viewer's browser draws the screen
 * itself from those, with the same code the app draws it with.
 *
 * The readings travel on a channel of their own (`stage`) on the same direct
 * link as the sound, so, like the picture, none of it passes through the relay.
 *
 * The hard part is time. A reading arrives sooner than the sound it belongs
 * to, because sound waits in a buffer that smooths the network out. So every
 * reading carries the moment it was true on the host's clock, and the viewer
 * works out which moment of the host's clock it is hearing now (`PartyClock`)
 * and shows each reading then, not on arrival.
 *
 * Everything here is plain arithmetic and checking, shared by the app's
 * window (which sends) and the remote's page (which draws).
 */
import type { ScoringChoice, ScoringMode } from './scoring'
import { TECHNIQUES, type Technique, type TechniqueEvent } from './techniques'
import type { LyricLine, Note } from './types'

/** The name of the channel the readings travel on. */
export const STAGE_CHANNEL = 'stage'
/** The longest single message on it, in characters. Anything longer is sent in parts. (Every browser carries 16 KB.) */
export const STAGE_PART = 15_000
/** The most parts one message may come in: a song of about a megabyte, far more than any has. */
const MOST_PARTS = 80
/** What a song may hold, at most. Anything bigger is not a song. */
const MOST_NOTES = 6000
const MOST_LINES = 1200
const MOST_WORDS = 120
const MOST_VOICES = 8

// ---------------------------------------------------------------- what is sent

/** The song being sung: everything the screen is drawn from that does not change from frame to frame. */
export interface FeedSong {
  t: 'song'
  title: string
  artist: string
  singer: string
  /** The notes as [start, length, pitch], in the key they were written in. */
  notes: [number, number, number][]
  lines: LyricLine[]
}

/** Where the run stands: sent when a viewer joins, and whenever it changes other than by singing (a restart, a jump, a key change). */
export interface FeedState {
  t: 'state'
  /** The host's clock when this was true, in milliseconds. */
  at: number
  /** How many semitones the song is moved by. */
  key: number
  mode: ScoringChoice
  /** Where the played part begins and how long it is, in seconds of the song. */
  start: number
  length: number
  /** The share of each note earned so far, in hundredths, in the notes' order. */
  shares: number[]
  /** Every technique spotted so far, as [kind, time, note]. */
  events: [number, number, number][]
  /**
   * How far the sound the host sends runs ahead of the host's own screen, in
   * milliseconds: the sound is taken before it reaches the speakers, and the
   * screen allows for the time the speakers take.
   */
  lead: number
  /** How late the sound the host sends is, as the host measured it (see `FeedLag`); null before it has. */
  lag: number | null
}

/**
 * How long the host takes to pick its own sound up for sending, in
 * milliseconds, measured by the host (src/shared/captureLag.ts). No figure a
 * viewer's browser has covers this part of the trip, so the host says.
 */
export interface FeedLag {
  t: 'lag'
  ms: number
}

/** One frame of the host's singing screen. */
export interface FeedFrame {
  t: 'f'
  at: number
  /** The song's position on the host's screen, in seconds. */
  time: number
  /** Whether the song is playing (false while paused). */
  on: boolean
  /** What each voice is singing (a pitch, or null for silence), and the credit each is earning (-1 when no note is sounding). */
  v: (number | null)[]
  c: number[]
  /** The note being judged and the share of it earned so far, in hundredths; -1 and 0 between notes. */
  n: number
  s: number
  /** Whether vibrato is showing, the run of notes hit, and how loud the singing is (hundredths). */
  vib: boolean
  combo: number
  level: number
  /** Techniques spotted since the last frame. */
  e?: [number, number, number][]
}

/** The run is over: its score. */
export interface FeedResult {
  t: 'result'
  at: number
  /** Null when nothing was scored. */
  score: number | null
  notesHit: number
  notesTotal: number
}

/** The singing screen has closed. */
export interface FeedEnd {
  t: 'end'
  at: number
}

/** The answer to a viewer's `ping`: the viewer's own time back, and the host's clock. */
export interface FeedPong {
  t: 'pong'
  c: number
  h: number
}

export type FeedMessage = FeedSong | FeedState | FeedFrame | FeedResult | FeedEnd | FeedPong | FeedLag

/** A viewer to the host: "what time is it there?", with its own time to be sent back. */
export interface FeedPing {
  t: 'ping'
  c: number
}

// ---------------------------------------------------------------- long messages, in parts

/** A message as it travels: whole if it is short, otherwise in numbered parts. */
export function inParts(text: string, size = STAGE_PART): string[] {
  if (text.length <= size) return [text]
  const count = Math.ceil(text.length / size)
  return Array.from({ length: count }, (_, index) => `#${index}/${count}#${text.slice(index * size, (index + 1) * size)}`)
}

/** Puts parts back together. Give it each message as it arrives; it answers with a whole one when there is one. */
export class Joiner {
  private parts: string[] = []
  private expected = 0

  take(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const head = /^#(\d{1,3})\/(\d{1,3})#/.exec(raw)
    if (!head) return raw.length <= STAGE_PART ? raw : null
    const index = Number(head[1])
    const count = Number(head[2])
    // Parts come in order on a channel that keeps order: anything else is not ours.
    if (count < 2 || count > MOST_PARTS || index !== this.parts.length || (index > 0 && count !== this.expected) || raw.length > STAGE_PART + head[0].length) {
      this.parts = []
      return null
    }
    this.expected = count
    this.parts.push(raw.slice(head[0].length))
    if (this.parts.length < count) return null
    const whole = this.parts.join('')
    this.parts = []
    return whole
  }
}

// ---------------------------------------------------------------- checking what arrives

const number = (value: unknown, low: number, high: number): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high ? value : null)
const text = (value: unknown, most: number): string => (typeof value === 'string' ? value.slice(0, most) : '')
const HOUR = 3 * 60 * 60

function triples(value: unknown, most: number, check: (triple: [number, number, number]) => boolean): [number, number, number][] | null {
  if (!Array.isArray(value) || value.length > most) return null
  const out: [number, number, number][] = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 3 || !entry.every((part) => typeof part === 'number' && Number.isFinite(part))) return null
    const triple = entry as [number, number, number]
    if (!check(triple)) return null
    out.push(triple)
  }
  return out
}

const isNote = ([start, length, pitch]: [number, number, number]): boolean => start >= 0 && start <= HOUR && length >= 0 && length <= 120 && pitch >= 0 && pitch <= 140
const isEvent = ([kind, time, note]: [number, number, number]): boolean => Number.isInteger(kind) && kind >= 0 && kind < TECHNIQUES.length && time >= -60 && time <= HOUR && Number.isInteger(note) && note >= 0 && note < MOST_NOTES

function line(value: unknown): LyricLine | null {
  const { start, end, words, ruby } = (value ?? {}) as Record<string, unknown>
  if (number(start, -60, HOUR) == null || number(end, -60, HOUR) == null || !Array.isArray(words) || words.length > MOST_WORDS) return null
  const clean: LyricLine = { start: start as number, end: end as number, words: [] }
  for (const word of words) {
    const { t, d, text: said } = (word ?? {}) as Record<string, unknown>
    if (number(t, -60, HOUR) == null || number(d, 0, 600) == null || typeof said !== 'string' || said.length > 200) return null
    clean.words.push({ t: t as number, d: d as number, text: said })
  }
  if (Array.isArray(ruby) && ruby.length <= MOST_WORDS * 4) {
    const spans = ruby.flatMap((span) => {
      const { s, e, r } = (span ?? {}) as Record<string, unknown>
      return Number.isInteger(s) && Number.isInteger(e) && typeof r === 'string' && r.length <= 40 && (s as number) >= 0 && (e as number) >= (s as number) ? [{ ...(span as object), s, e, r }] : []
    })
    if (spans.length) clean.ruby = spans as LyricLine['ruby']
  }
  return clean
}

/**
 * A message from the host, checked; null for anything else.
 *
 * A viewer's page draws what this says, so nothing is taken on trust: every
 * number has to be a sensible one, every list a short one, and words are
 * only ever drawn as text.
 */
export function fromFeed(raw: string): FeedMessage | null {
  let message: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    message = value as Record<string, unknown>
  } catch {
    return null
  }
  const at = number(message.at, 0, Number.MAX_SAFE_INTEGER)
  switch (message.t) {
    case 'pong': {
      const c = number(message.c, 0, Number.MAX_SAFE_INTEGER)
      const h = number(message.h, 0, Number.MAX_SAFE_INTEGER)
      return c != null && h != null ? { t: 'pong', c, h } : null
    }
    case 'lag': {
      const ms = number(message.ms, 0, 1000)
      return ms != null ? { t: 'lag', ms } : null
    }
    case 'end':
      return at != null ? { t: 'end', at } : null
    case 'result': {
      const notesHit = number(message.notesHit, 0, MOST_NOTES)
      const notesTotal = number(message.notesTotal, 0, MOST_NOTES)
      if (at == null || notesHit == null || notesTotal == null) return null
      return { t: 'result', at, score: number(message.score, 0, 100), notesHit, notesTotal }
    }
    case 'song': {
      const notes = triples(message.notes, MOST_NOTES, isNote)
      if (!notes || !Array.isArray(message.lines) || message.lines.length > MOST_LINES) return null
      const lines: LyricLine[] = []
      for (const entry of message.lines) {
        const clean = line(entry)
        if (!clean) return null
        lines.push(clean)
      }
      return { t: 'song', title: text(message.title, 200), artist: text(message.artist, 200), singer: text(message.singer, 60), notes, lines }
    }
    case 'state': {
      const key = number(message.key, -24, 24)
      const lead = number(message.lead, 0, 2000)
      const start = number(message.start, 0, HOUR)
      const length = number(message.length, 0, HOUR)
      const mode = message.mode === 'off' || message.mode === 'easy' || message.mode === 'hard' ? message.mode : null
      const events = triples(message.events, MOST_NOTES * 2, isEvent)
      const shares = Array.isArray(message.shares) && message.shares.length <= MOST_NOTES && message.shares.every((share) => number(share, 0, 100) != null) ? (message.shares as number[]) : null
      return at != null && key != null && lead != null && start != null && length != null && mode && events && shares ? { t: 'state', at, key, mode, start, length, shares, events, lead, lag: number(message.lag, 0, 1000) } : null
    }
    case 'f': {
      const time = number(message.time, -60, HOUR)
      const n = number(message.n, -1, MOST_NOTES)
      const s = number(message.s, 0, 100)
      const combo = number(message.combo, 0, MOST_NOTES)
      const level = number(message.level, 0, 100)
      const { v, c } = message
      if (at == null || time == null || n == null || s == null || combo == null || level == null) return null
      if (!Array.isArray(v) || !Array.isArray(c) || v.length > MOST_VOICES || c.length !== v.length) return null
      if (!v.every((midi) => midi === null || number(midi, 0, 140) != null) || !c.every((credit) => number(credit, -1, 1) != null)) return null
      const frame: FeedFrame = { t: 'f', at, time, on: message.on === true, v: v as (number | null)[], c: c as number[], n, s, vib: message.vib === true, combo, level }
      if (message.e !== undefined) {
        const e = triples(message.e, 40, isEvent)
        if (!e) return null
        frame.e = e
      }
      return frame
    }
    default:
      return null
  }
}

/** A message from a viewer, checked; null for anything else. */
export function fromFeedViewer(raw: unknown): FeedPing | null {
  if (typeof raw !== 'string' || raw.length > 64) return null
  try {
    const message = JSON.parse(raw) as Record<string, unknown>
    const c = number(message?.c, 0, Number.MAX_SAFE_INTEGER)
    return message?.t === 'ping' && c != null ? { t: 'ping', c } : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- techniques, as numbers

export const packEvent = (event: TechniqueEvent): [number, number, number] => [TECHNIQUES.indexOf(event.kind), Math.round(event.time * 1000) / 1000, event.note]
export const unpackEvent = ([kind, time, note]: [number, number, number]): TechniqueEvent => ({ kind: TECHNIQUES[kind] as Technique, time, note })

// ---------------------------------------------------------------- the score, as the viewer holds it

/**
 * The part of the score the pitch panel reads: how much of each note has been
 * earned. The app works it out from the singing; a viewer is simply told.
 */
export class DrawnScore {
  private shares: number[] = []
  mode: ScoringMode = 'easy'

  /** Start again from what the host says stands. */
  reset(shares: readonly number[], mode: ScoringChoice): void {
    this.shares = shares.map((share) => share / 100)
    this.mode = mode === 'hard' ? 'hard' : 'easy'
  }

  set(index: number, hundredths: number): void {
    if (index >= 0 && index < this.shares.length) this.shares[index] = hundredths / 100
  }

  share(index: number): number {
    return this.shares[index] ?? 0
  }
}

// ---------------------------------------------------------------- which moment of the host's clock is being heard

/** The middle one of a few numbers. */
function middle(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

/** A change of this size or more in what is being heard is a jump (a reconnect, a buffer emptied), not drift: go straight there. */
export const CLOCK_JUMP_MS = 400
/** Otherwise the clock closes this share of the gap each second, so the words never lurch. */
export const CLOCK_EASE = 1.5

/**
 * How a viewer's clock follows a new measurement of what it is hearing.
 *
 * `shown` is the shift in use now and `wanted` is what the latest
 * measurements say it should be, both in milliseconds; `seconds` is the time
 * since the last frame. The answer is the shift to use for this frame.
 *
 * The trade: going straight to `wanted` keeps the words exactly on the sound
 * but makes them stutter whenever the measurement wobbles by a few
 * milliseconds; easing hides the wobble but leaves the words a little off the
 * sound while it catches up.
 */
export function settle(shown: number, wanted: number, seconds: number): number {
  const gap = wanted - shown
  if (Math.abs(gap) >= CLOCK_JUMP_MS) return wanted
  return shown + gap * Math.min(seconds * CLOCK_EASE, 1)
}

/**
 * Works out, for a viewer, which moment of the host's clock it is hearing.
 *
 * Two kinds of measurement feed it:
 *
 * - `heard(local, host)`: the browser's own statement that at `local` (this
 *   device's clock) the sound coming out of the speakers was sent by the host
 *   at `host` (the host's clock). This is exact, and needs no knowledge of how
 *   the two clocks differ. Chrome gives it a few seconds into a stream.
 * - Failing that, `ponged(...)` compares the two clocks by asking the host the
 *   time, and `lagging(ms)` says roughly how long sound takes to get from the
 *   host to these speakers. Together they give the same answer, less exactly.
 *
 * All times are in milliseconds.
 */
export class PartyClock {
  /** Recent differences (host's clock at the moment being heard, minus this device's clock). */
  private readonly exact: number[] = []
  /** The host's clock minus this one, from the quickest answer to "what time is it there?" so far. */
  private offset: { ms: number; trip: number } | null = null
  private lag: number | null = null
  private shown: number | null = null
  private last = 0

  constructor(private readonly keep = 9) {}

  heard(local: number, host: number): void {
    const shift = host - local
    if (!Number.isFinite(shift)) return
    this.exact.push(shift)
    if (this.exact.length > this.keep) this.exact.shift()
  }

  /** The host answered a question sent at `sent` and received at `received` (this device's clock) with its own time, `host`. */
  ponged(sent: number, received: number, host: number): void {
    const trip = received - sent
    if (!(trip >= 0) || trip > 5000) return
    // The answer that came back quickest was held up least, so it says most about the two clocks.
    if (!this.offset || trip <= this.offset.trip) this.offset = { ms: host - (sent + trip / 2), trip }
  }

  /** Roughly how long sound takes from the host to these speakers. */
  lagging(ms: number | null): void {
    if (ms != null && Number.isFinite(ms) && ms >= 0) this.lag = ms
  }

  /** Forget the measurements of the sound (the link was made again); what is known of the two clocks still holds. */
  restart(): void {
    this.exact.length = 0
    this.lag = null
    this.shown = null
  }

  /** True once the browser itself has said what is being heard. */
  get isExact(): boolean {
    return this.exact.length > 0
  }

  private get wanted(): number | null {
    if (this.exact.length) return middle(this.exact)
    return this.offset && this.lag != null ? this.offset.ms - this.lag : null
  }

  /** The moment of the host's clock being heard at `local`, or null before anything has been measured. Call once a frame. */
  hearing(local: number): number | null {
    const wanted = this.wanted
    if (wanted == null) return null
    this.shown = this.shown == null ? wanted : settle(this.shown, wanted, Math.max(local - this.last, 0) / 1000)
    this.last = local
    return local + this.shown
  }

  /** How far behind the host this viewer hears, in milliseconds; null until both the sound and the clocks have been measured. */
  get delay(): number | null {
    const wanted = this.wanted
    if (wanted == null || !this.offset) return null
    const delay = this.offset.ms - wanted
    return delay >= 0 && delay <= 10_000 ? Math.round(delay) : null
  }
}

/** Chrome counts the host's clock from 1900 when it says what is being heard; clocks in a page count from 1970. */
export const NTP_EPOCH_MS = 2_208_988_800_000

/** The host's clock for a browser's "estimated playout timestamp", which may be counted from either year. */
export const playoutClock = (timestamp: number): number => (timestamp > NTP_EPOCH_MS ? timestamp - NTP_EPOCH_MS : timestamp)

// ---------------------------------------------------------------- readings waiting for their moment

/**
 * Holds what has arrived from the host until the viewer hears the moment it
 * belongs to. Readings come in the host's order; `due(until)` hands over, in
 * that order, everything that was true at or before `until`.
 */
export class Waiting<Message extends { at: number }> {
  private queue: Message[] = []

  constructor(private readonly most = 2000) {}

  add(message: Message): void {
    this.queue.push(message)
    // The sound stopped for a long time, or never came: the oldest readings are let go.
    if (this.queue.length > this.most) this.queue.splice(0, this.queue.length - this.most)
  }

  due(until: number): Message[] {
    let count = 0
    while (count < this.queue.length && this.queue[count].at <= until) count++
    return count ? this.queue.splice(0, count) : []
  }

  clear(): void {
    this.queue = []
  }

  get size(): number {
    return this.queue.length
  }
}

/** The song as the drawing code wants it: notes as objects, moved to the key being sung. */
export const feedNotes = (song: FeedSong, key: number): Note[] => song.notes.map(([t, d, p]) => ({ t, d, p: p + key }))
