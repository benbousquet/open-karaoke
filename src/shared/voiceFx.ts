/**
 * Effects for a singing voice: the reverbs and echoes, what each preset is
 * made of, and the guard that turns the voice down when a microphone starts
 * to howl.
 *
 * Nothing here touches the audio engine. It says what to build (times,
 * levels, the reverb's impulse as plain samples); src/renderer/src/audio/
 * monitor.ts builds it. That keeps the choices testable, and lets the same
 * rooms be used on a live microphone and on a recording.
 */

// ---------------------------------------------------------------- rooms

/** A room's reverb: how long it rings, and how the ring is coloured. */
export interface ReverbShape {
  /** How long the ring takes to fall by 60 dB, in seconds. */
  seconds: number
  /** The gap before the ring starts, in milliseconds: the distance to the nearest wall. */
  predelayMs: number
  /** The tone of the ring as it starts and as it ends, as low-pass corners in Hz. Rooms lose their treble first. */
  brightHz: number
  darkHz: number
  /** How many separate early echoes come before the wash, and over how many milliseconds. */
  reflections: number
  reflectionsMs: number
}

/** A repeating echo. */
export interface EchoShape {
  /** The gap between repeats, in milliseconds. */
  delayMs: number
  /** How much of each repeat comes back as the next one, 0 to 1. */
  feedback: number
  /** Repeats get duller: the low-pass corner each one passes through, in Hz. */
  toneHz: number
}

export const ROOM: ReverbShape = { seconds: 0.55, predelayMs: 6, brightHz: 9000, darkHz: 3200, reflections: 7, reflectionsMs: 28 }
export const HALL: ReverbShape = { seconds: 2.3, predelayMs: 24, brightHz: 7500, darkHz: 1800, reflections: 9, reflectionsMs: 70 }
/** The short bright ring behind a karaoke echo. */
export const PLATE: ReverbShape = { seconds: 1.1, predelayMs: 10, brightHz: 10000, darkHz: 4200, reflections: 4, reflectionsMs: 20 }

export const SLAP: EchoShape = { delayMs: 250, feedback: 0.42, toneHz: 3600 }
export const KARAOKE_ECHO: EchoShape = { delayMs: 165, feedback: 0.5, toneHz: 4200 }

/** A small random-number maker that gives the same numbers every time for the same seed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The sound of one clap in a room, as samples: what a reverb is made from.
 *
 * It is noise that dies away, a little different in each ear, losing its
 * treble as it goes, with a few distinct early echoes in front. Made from a
 * fixed seed, so a room sounds the same every time. Each channel is scaled to
 * the same total energy, so rooms of different sizes come out about as loud.
 */
export function makeImpulse(shape: ReverbShape, sampleRate: number, channels = 2): Float32Array[] {
  const predelay = Math.round((shape.predelayMs / 1000) * sampleRate)
  const ring = Math.max(1, Math.round(shape.seconds * sampleRate))
  const length = predelay + ring
  // Falling by 60 dB over `seconds` is multiplying by e^(-6.91 t / seconds).
  const fall = Math.log(1000) / ring
  const out: Float32Array[] = []
  for (let channel = 0; channel < channels; channel++) {
    const random = seeded(0x5eed + channel * 7919)
    const samples = new Float32Array(length)
    let held = 0
    for (let i = 0; i < ring; i++) {
      const along = i / ring
      // A one-pole low-pass whose corner slides from bright to dark as the ring dies.
      const corner = shape.brightHz * (shape.darkHz / shape.brightHz) ** along
      const keep = Math.exp((-2 * Math.PI * corner) / sampleRate)
      held = (1 - keep) * (random() * 2 - 1) + keep * held
      // The first few milliseconds swell in, so the ring does not start with a click.
      const swell = Math.min(1, i / (0.004 * sampleRate))
      samples[predelay + i] = held * Math.exp(-fall * i) * swell
    }
    // Early echoes: single sharp returns, each a little later and quieter.
    const span = Math.max(1, Math.round((shape.reflectionsMs / 1000) * sampleRate))
    for (let n = 0; n < shape.reflections; n++) {
      const at = predelay + Math.min(ring - 1, Math.round(((n + random() * 0.8) / shape.reflections) * span))
      samples[at] += (random() > 0.5 ? 1 : -1) * 0.6 * (1 - n / (shape.reflections + 1))
    }
    let energy = 0
    for (let i = 0; i < length; i++) energy += samples[i] * samples[i]
    const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0
    for (let i = 0; i < length; i++) samples[i] *= scale
    out.push(samples)
  }
  return out
}

// ---------------------------------------------------------------- hearing yourself

export const MONITOR_PRESETS = ['plain', 'room', 'hall', 'echo', 'karaoke'] as const
export type MonitorPreset = (typeof MONITOR_PRESETS)[number]

/** Whether the microphones are played through the speakers while singing, and how. */
export interface MonitorSettings {
  on: boolean
  preset: MonitorPreset
  /** How much of the effect is heard, 0 to 1. */
  amount: number
  /** How loud the voice is, 0 to 1.5 (1 = as the microphone gives it). */
  volume: number
}

export const MAX_MONITOR_VOLUME = 1.5
export const DEFAULT_MONITOR: MonitorSettings = { on: false, preset: 'room', amount: 0.5, volume: 0.8 }

const clamp = (value: unknown, low: number, high: number, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback)

/** Settings as they were saved, made safe: anything missing or odd becomes the default. Off unless clearly on. */
export function parseMonitor(saved: unknown): MonitorSettings {
  const raw = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof MonitorSettings, unknown>>
  return {
    on: raw.on === true,
    preset: MONITOR_PRESETS.includes(raw.preset as MonitorPreset) ? (raw.preset as MonitorPreset) : DEFAULT_MONITOR.preset,
    amount: clamp(raw.amount, 0, 1, DEFAULT_MONITOR.amount),
    volume: clamp(raw.volume, 0, MAX_MONITOR_VOLUME, DEFAULT_MONITOR.volume),
  }
}

/** What to build for a voice: each part with its level, or null where the preset has none. */
export interface FxPlan {
  /** The voice itself. Always whole: effects are added to it, so it never arrives later than it must. */
  dry: number
  reverb: { shape: ReverbShape; level: number; channels: 1 | 2 } | null
  echo: { shape: EchoShape; level: number } | null
  /** The volume of everything together. */
  volume: number
}

/** In efficiency mode a reverb rings for no longer than this, in one channel: a long stereo ring is the only costly part. */
export const LIGHT_REVERB_SECONDS = 0.8

/**
 * The effects for a preset at an amount. `light` is efficiency mode: the same
 * presets, with the reverb cut short and in mono.
 */
export function planFx(preset: MonitorPreset, amount: number, volume: number, light = false): FxPlan {
  const much = Math.min(1, Math.max(0, amount))
  const room = (shape: ReverbShape, level: number): FxPlan['reverb'] =>
    much > 0 ? { shape: light ? { ...shape, seconds: Math.min(shape.seconds, LIGHT_REVERB_SECONDS) } : shape, level: level * much, channels: light ? 1 : 2 } : null
  const repeat = (shape: EchoShape, level: number): FxPlan['echo'] => (much > 0 ? { shape, level: level * much } : null)
  const plan: FxPlan = { dry: 1, reverb: null, echo: null, volume: Math.min(MAX_MONITOR_VOLUME, Math.max(0, volume)) }
  if (preset === 'room') plan.reverb = room(ROOM, 0.9)
  if (preset === 'hall') plan.reverb = room(HALL, 1.1)
  if (preset === 'echo') plan.echo = repeat(SLAP, 0.7)
  if (preset === 'karaoke') {
    plan.echo = repeat(KARAOKE_ECHO, 0.6)
    plan.reverb = room(PLATE, 0.55)
  }
  return plan
}

/** The loudest the played voice may get, as a share of full scale. */
export const MONITOR_CEILING = 0.9

/**
 * The loudest sound the limiter's curve covers, as a multiple of full scale.
 * A wave shaper only reads inputs from -1 to 1, so the sound must be divided
 * by this on its way in; anything louder still is held at the ceiling.
 */
export const LIMITER_REACH = 4

/**
 * The curve of a limiter that adds no delay: sound below the knee passes
 * untouched, and anything louder is bent over so it never passes the ceiling.
 * Given as the table a wave shaper wants: outputs for inputs from -`reach` to
 * +`reach`, which the shaper must be fed divided by `reach`.
 */
export function limiterCurve(points = 2049, reach = LIMITER_REACH, knee = 0.6, ceiling = MONITOR_CEILING): Float32Array {
  const curve = new Float32Array(points)
  const room = ceiling - knee
  for (let i = 0; i < points; i++) {
    const input = ((i / (points - 1)) * 2 - 1) * reach
    const size = Math.abs(input)
    const bent = size <= knee ? size : knee + room * Math.tanh((size - knee) / room)
    curve[i] = Math.sign(input) * bent
  }
  return curve
}

// ---------------------------------------------------------------- howling

/** The played voice is "pinned" when it is this loud before the limiter. A voice sung normally is nowhere near. */
export const HOWL_LEVEL = 0.85
/** Pinned for this long without a break is a howl, not a singer: nobody holds a note at the ceiling this evenly. */
export const HOWL_MS = 600
/** A dip shorter than this does not count as a break. */
export const HOWL_GAP_MS = 60
/** After a howl the voice is silent for this long, so the ringing dies away... */
export const HOWL_REST_MS = 900
/** ...then comes back this much quieter each time, and never below the floor. */
export const HOWL_STEP = 0.5
export const HOWL_FLOOR = 0.125

/**
 * Notices a microphone howling (its own sound coming back through the
 * speakers, louder each trip) and says how far to turn the voice down.
 *
 * A howl cannot be prevented from here, only cut short: it needs the room's
 * echo to be louder than the voice, which depends on where the microphone and
 * the speakers are. What it does is keep a howl to about half a second at a
 * limited volume, then bring the voice back quieter, and again quieter if it
 * howls again.
 */
export class HowlGuard {
  /** What the voice's volume is multiplied by: 1 until there has been a howl. */
  trim = 1
  /** How many howls there have been. */
  howls = 0
  private pinnedSince: number | null = null
  private lastPinned = -Infinity
  private restUntil = -Infinity

  /**
   * Take one reading: the played voice's peak since the last (before the
   * limiter), and the time in milliseconds. Returns what to multiply the
   * voice's volume by right now: 0 while resting after a howl, otherwise `trim`.
   */
  push(peak: number, now: number): number {
    if (now < this.restUntil) return 0
    if (peak >= HOWL_LEVEL) {
      if (this.pinnedSince == null) this.pinnedSince = now
      this.lastPinned = now
      if (now - this.pinnedSince >= HOWL_MS) {
        this.howls++
        this.trim = Math.max(HOWL_FLOOR, this.trim * HOWL_STEP)
        this.pinnedSince = null
        this.restUntil = now + HOWL_REST_MS
        return 0
      }
    } else if (now - this.lastPinned > HOWL_GAP_MS) {
      this.pinnedSince = null
    }
    return this.trim
  }

  /** A new song, or the singer moved the volume: start again at full. */
  reset(): void {
    this.trim = 1
    this.howls = 0
    this.pinnedSince = null
    this.lastPinned = this.restUntil = -Infinity
  }
}

/**
 * How late the singer hears their own voice, in milliseconds: the time the
 * microphone takes to hand sound over, plus the time the speakers take to
 * play it. The effects add nothing to the voice itself. Null when the system
 * reports none of it.
 */
export function monitorLatencyMs(inputSeconds: number | undefined, baseSeconds: number | undefined, outputSeconds: number | undefined): number | null {
  const parts = [inputSeconds, baseSeconds, outputSeconds].filter((part): part is number => typeof part === 'number' && Number.isFinite(part) && part > 0)
  return parts.length ? Math.round(parts.reduce((sum, part) => sum + part, 0) * 1000) : null
}

/** Above this the voice is heard as a separate echo of itself, which throws singers off (Bluetooth speakers, most TVs). */
export const LATE_MONITOR_MS = 60
