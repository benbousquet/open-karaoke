import { DEFAULT_MONITOR, HowlGuard, LIMITER_REACH, limiterCurve, makeImpulse, monitorLatencyMs, parseMonitor, planFx, type FxPlan, type MonitorSettings } from '@shared/voiceFx'
import { useSyncExternalStore } from 'react'

/**
 * Hearing yourself: the microphones played through the speakers while
 * singing, with a reverb or an echo.
 *
 * Off unless switched on in Settings or the quick settings. The choice is
 * kept on this computer, like the speakers and the microphones.
 */
const KEY = 'voiceMonitor'
/** Fired on `window` when the choice changes, so a song that is playing follows at once. */
export const MONITOR_CHANGED = 'utabako:monitor-changed'
/** Fired on `window` when the voice starts or stops being played (see `monitorLive`). */
export const MONITOR_LIVE = 'utabako:monitor-live'

export function loadMonitor(): MonitorSettings {
  try {
    return parseMonitor(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return { ...DEFAULT_MONITOR }
  }
}

export function saveMonitor(next: MonitorSettings): void {
  localStorage.setItem(KEY, JSON.stringify(parseMonitor(next)))
  window.dispatchEvent(new Event(MONITOR_CHANGED))
}

/** What the monitor is doing right now, for the controls to show. */
export interface MonitorStatus {
  /** The voice is being played this moment: switched on, a song is open, and a microphone is. */
  live: boolean
  /** How late the singer hears themselves, in milliseconds, where the system says. */
  latencyMs: number | null
  /** How many times this song the voice was turned down because a microphone howled. */
  howls: number
  /** A watch party that is not to carry the singers' voices is on, so they are not played. */
  held: boolean
}

let status: MonitorStatus = { live: false, latencyMs: null, howls: 0, held: false }
const listeners = new Set<() => void>()
function report(next: Partial<MonitorStatus>): void {
  const merged = { ...status, ...next }
  if (merged.live === status.live && merged.latencyMs === status.latencyMs && merged.howls === status.howls && merged.held === status.held) return
  const liveChanged = merged.live !== status.live
  status = merged
  for (const listener of listeners) listener()
  if (liveChanged) window.dispatchEvent(new Event(MONITOR_LIVE))
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useMonitorStatus = (): MonitorStatus => useSyncExternalStore(subscribe, () => status)
/**
 * Whether the app itself is playing the singers' voices right now. Anything
 * that sends the app's sound on (a watch party) already carries the voices
 * while this is true, and must not add the microphones a second time.
 */
export const monitorLive = (): boolean => status.live

/** Fired on `window` when what a watch party allows changes. */
const MONITOR_ALLOWED = 'utabako:monitor-allowed'
let allowed = true
/**
 * Said by the watch party (see `partyAllowsMonitor`): a party sends viewers
 * everything the app plays, so while one is on without the singers'
 * microphones, the voices must not be played at all.
 */
export function setMonitorAllowed(next: boolean): void {
  if (next === allowed) return
  allowed = next
  report({ held: !next })
  window.dispatchEvent(new Event(MONITOR_ALLOWED))
}

/** One microphone, as the monitor needs it. */
export interface MonitoredMic {
  source: AudioNode
  latency?: number
}

interface Effects {
  nodes: AudioNode[]
}

/**
 * Plays the microphones through the speakers, on the song's own audio
 * context so the voice leaves by the same device as the music.
 *
 * It is one more listener on each microphone. The pitch reader and the cover
 * recorder listen to the microphone directly, before any of this, so neither
 * scoring nor a recording hears the effects or the volume chosen here.
 *
 *   microphones -> mono -> rumble filter -+-> (dry) ------------+-> volume -> limiter -> speakers
 *                                         +-> reverb -----------+
 *                                         +-> echo (repeating) -+
 *
 * The dry path has no delay of its own; the reverb and the echo are added
 * beside it. The limiter is a wave shaper, which adds none either.
 */
export class VoiceMonitor {
  private readonly input: GainNode
  private readonly filter: BiquadFilterNode
  private readonly bus: GainNode
  private readonly tap: AnalyserNode
  private readonly scale: GainNode
  private readonly limiter: WaveShaperNode
  private readonly heard: Float32Array<ArrayBuffer>
  private readonly guard = new HowlGuard()
  private settings = loadMonitor()
  private effects: Effects = { nodes: [] }
  private built = ''
  private mics: MonitoredMic[] = []
  private connected: AudioNode[] = []
  private active = true
  private factor = 1
  private readonly onChange = () => this.apply(loadMonitor())
  private readonly onAllowed = () => this.sync()

  constructor(
    private readonly context: AudioContext,
    /** Efficiency mode: the reverb is cut short and in mono. */
    private readonly light = false,
  ) {
    this.input = new GainNode(context, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    // Below a voice there is only rumble and handling noise, and low feedback.
    this.filter = new BiquadFilterNode(context, { type: 'highpass', frequency: 90, Q: 0.7 })
    this.bus = new GainNode(context, { gain: 0 })
    this.tap = new AnalyserNode(context, { fftSize: 2048 })
    this.heard = new Float32Array(this.tap.fftSize)
    this.limiter = new WaveShaperNode(context, { curve: limiterCurve(), oversample: 'none' })
    this.input.connect(this.filter)
    this.bus.connect(this.tap)
    // The shaper reads inputs from -1 to 1 only: the sound is scaled into that range, and the curve gives it back at its own size.
    this.scale = new GainNode(context, { gain: 1 / LIMITER_REACH })
    this.bus.connect(this.scale).connect(this.limiter).connect(context.destination)
    window.addEventListener(MONITOR_CHANGED, this.onChange)
    window.addEventListener(MONITOR_ALLOWED, this.onAllowed)
    this.apply(this.settings)
  }

  /** The microphones that are open now. Call again whenever they change. */
  setMics(mics: MonitoredMic[]): void {
    this.mics = mics
    this.sync()
  }

  /** Between songs and on the results nobody is singing: the voice is not played then. */
  setActive(active: boolean): void {
    if (active === this.active) return
    this.active = active
    this.sync()
  }

  private get playing(): boolean {
    return this.settings.on && allowed && this.active && this.mics.length > 0 && this.context.state !== 'closed'
  }

  /** Use these settings: build the effects they ask for, and connect or let go of the microphones. */
  apply(settings: MonitorSettings): void {
    const moved = settings.volume !== this.settings.volume || settings.on !== this.settings.on
    this.settings = settings
    // Turning it on again, or moving the volume, is the singer taking charge: forget earlier howls.
    if (moved) this.guard.reset()
    const plan = planFx(settings.preset, settings.amount, settings.volume, this.light)
    const shape = JSON.stringify([plan.reverb?.shape, plan.reverb?.channels, plan.echo?.shape])
    if (shape !== this.built || !this.effects.nodes.length) {
      this.built = shape
      this.rebuild(plan)
    } else {
      this.levels(plan)
    }
    this.sync()
  }

  private reverbSend: GainNode | null = null
  private echoSend: GainNode | null = null

  private levels(plan: FxPlan): void {
    const now = this.context.currentTime
    this.reverbSend?.gain.setTargetAtTime(plan.reverb?.level ?? 0, now, 0.02)
    this.echoSend?.gain.setTargetAtTime(plan.echo?.level ?? 0, now, 0.02)
  }

  private rebuild(plan: FxPlan): void {
    const { context } = this
    for (const node of this.effects.nodes) node.disconnect()
    this.filter.disconnect()
    const nodes: AudioNode[] = []
    const dry = new GainNode(context, { gain: plan.dry })
    this.filter.connect(dry).connect(this.bus)
    nodes.push(dry)
    this.reverbSend = this.echoSend = null
    if (plan.reverb) {
      const impulse = makeImpulse(plan.reverb.shape, context.sampleRate, plan.reverb.channels)
      const buffer = context.createBuffer(impulse.length, impulse[0].length, context.sampleRate)
      impulse.forEach((samples, channel) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
      const send = new GainNode(context, { gain: plan.reverb.level })
      // The impulse is already scaled; the engine's own scaling would make short rooms louder than long ones.
      const room = new ConvolverNode(context, { buffer, disableNormalization: true })
      this.filter.connect(send).connect(room).connect(this.bus)
      this.reverbSend = send
      nodes.push(send, room)
    }
    if (plan.echo) {
      const send = new GainNode(context, { gain: plan.echo.level })
      const delay = new DelayNode(context, { delayTime: plan.echo.shape.delayMs / 1000, maxDelayTime: 1 })
      const tone = new BiquadFilterNode(context, { type: 'lowpass', frequency: plan.echo.shape.toneHz, Q: 0.5 })
      const back = new GainNode(context, { gain: plan.echo.shape.feedback })
      this.filter.connect(send).connect(delay).connect(tone).connect(this.bus)
      // Each repeat, already dulled, goes round again a little quieter.
      tone.connect(back).connect(delay)
      this.echoSend = send
      nodes.push(send, delay, tone, back)
    }
    this.effects = { nodes }
  }

  /** Make what is connected match what should be, and say so. */
  private sync(): void {
    const want = this.playing ? this.mics.map((mic) => mic.source) : []
    for (const source of this.connected) {
      if (want.includes(source)) continue
      try {
        source.disconnect(this.input)
      } catch {
        // the microphone was closed first, which lets go of everything
      }
    }
    for (const source of want) if (!this.connected.includes(source)) source.connect(this.input)
    this.connected = want
    if (this.context.state !== 'closed') this.bus.gain.setTargetAtTime(this.playing ? this.settings.volume * this.factor : 0, this.context.currentTime, 0.015)
    const slowest = Math.max(0, ...this.mics.map((mic) => mic.latency ?? 0))
    report({
      live: this.playing,
      latencyMs: this.mics.length ? monitorLatencyMs(slowest, this.context.baseLatency, this.context.outputLatency) : null,
      howls: this.guard.howls,
    })
  }

  /** Once a frame: listen for a howl, and turn the voice down if there is one. */
  watch(now: number): void {
    if (!this.playing) return
    this.tap.getFloatTimeDomainData(this.heard)
    let peak = 0
    for (let i = 0; i < this.heard.length; i++) peak = Math.max(peak, Math.abs(this.heard[i]))
    // The tap is after the volume, so a voice already turned down is judged as it is played.
    const factor = this.guard.push(peak, now)
    if (factor === this.factor) return
    this.factor = factor
    this.sync()
  }

  close(): void {
    window.removeEventListener(MONITOR_CHANGED, this.onChange)
    window.removeEventListener(MONITOR_ALLOWED, this.onAllowed)
    this.mics = []
    this.sync()
    for (const node of [...this.effects.nodes, this.input, this.filter, this.bus, this.tap, this.scale, this.limiter]) node.disconnect()
    report({ live: false, latencyMs: null, howls: 0, held: !allowed })
  }
}
