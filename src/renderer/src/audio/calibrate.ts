/**
 * Measuring the microphone delay.
 *
 * The app plays a short beep and listens for it on the microphone. The time
 * between sending the beep and hearing it is the whole round trip: out
 * through the speakers (a Bluetooth speaker or TV can add a quarter second),
 * across the room, and back in through the microphone. Scoring needs to
 * shift by that much to line your voice up with the music.
 */

export const BEEP_HZ = 2000
const BEEP_SECONDS = 0.06
const BEEPS = 6
/** Results further apart than this mean something interfered; don't trust them. */
const MAX_SPREAD_SECONDS = 0.06

export const DEFAULT_MIC_DELAY_MS = 80
export const MIC_DELAY_KEY = 'micDelayMs'

export function loadMicDelay(): number {
  const raw = localStorage.getItem(MIC_DELAY_KEY)
  const value = Number(raw)
  return raw != null && Number.isFinite(value) ? value : DEFAULT_MIC_DELAY_MS
}

export function saveMicDelay(ms: number): void {
  localStorage.setItem(MIC_DELAY_KEY, String(Math.round(ms)))
}

/**
 * Find where a beep of `frequency` starts in `samples`. Returns a sample
 * index, or null if no clear beep is there.
 *
 * Works by measuring how much of that one frequency is present in each 2 ms
 * slice (the Goertzel algorithm: a single-frequency slice of a Fourier
 * transform). Looking at one frequency ignores most room noise and voices.
 */
export function findBeep(samples: Float32Array, sampleRate: number, frequency = BEEP_HZ): number | null {
  const hop = Math.round(sampleRate * 0.002)
  const window = hop * 2
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate)
  const power: number[] = []
  for (let start = 0; start + window <= samples.length; start += hop) {
    let previous = 0
    let beforeThat = 0
    for (let i = start; i < start + window; i++) {
      const value = samples[i] + coefficient * previous - beforeThat
      beforeThat = previous
      previous = value
    }
    power.push(previous * previous + beforeThat * beforeThat - coefficient * previous * beforeThat)
  }
  if (power.length === 0) return null

  const peak = Math.max(...power)
  const typical = [...power].sort((a, b) => a - b)[power.length >> 1]
  // A real beep towers over the background. `window * window * 1e-5` is a
  // floor that rejects digital near-silence, where any ratio looks large.
  if (peak < 40 * typical || peak < window * window * 1e-5) return null

  const first = power.findIndex((value) => value > peak * 0.25)
  return first * hop
}

export interface DelayResult {
  /** The measured round trip in milliseconds. */
  roundTripMs: number
  /** How many of the beeps were heard clearly. */
  heard: number
}

/** Combine several measurements into one answer, or null if they disagree. */
export function combine(delays: number[]): DelayResult | null {
  if (delays.length < 3) return null
  const sorted = [...delays].sort((a, b) => a - b)
  const middle = sorted.slice(1, -1).length >= 2 ? sorted.slice(1, -1) : sorted // drop best and worst
  if (middle[middle.length - 1] - middle[0] > MAX_SPREAD_SECONDS) return null
  return { roundTripMs: sorted[sorted.length >> 1] * 1000, heard: delays.length }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Play a series of beeps and time how long each takes to come back.
 * `analyser` must be fed by the microphone and belong to `context`.
 */
export async function measureRoundTrip(
  context: AudioContext,
  analyser: AnalyserNode,
  onBeep: (index: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<DelayResult | null> {
  analyser.fftSize = 32768 // the largest allowed: 0.68 s of sound at 48 kHz
  const samples = new Float32Array(analyser.fftSize)
  const listenFor = analyser.fftSize / context.sampleRate - BEEP_SECONDS - 0.07
  const delays: number[] = []

  for (let index = 0; index < BEEPS && !isCancelled(); index++) {
    onBeep(index, BEEPS)
    const sentAt = context.currentTime + 0.12
    const tone = context.createOscillator()
    const volume = context.createGain()
    tone.frequency.value = BEEP_HZ
    // Fade in and out over 5 ms so the beep doesn't click.
    volume.gain.setValueAtTime(0, sentAt)
    volume.gain.linearRampToValueAtTime(0.5, sentAt + 0.005)
    volume.gain.setValueAtTime(0.5, sentAt + BEEP_SECONDS - 0.005)
    volume.gain.linearRampToValueAtTime(0, sentAt + BEEP_SECONDS)
    tone.connect(volume).connect(context.destination)
    tone.start(sentAt)
    tone.stop(sentAt + BEEP_SECONDS)

    await sleep((0.12 + BEEP_SECONDS + listenFor) * 1000)
    analyser.getFloatTimeDomainData(samples)
    const readAt = context.currentTime
    const found = findBeep(samples, context.sampleRate)
    if (found != null) {
      // The buffer ends "now", so sample `found` was heard this long ago:
      const heardAt = readAt - (samples.length - found) / context.sampleRate
      const delay = heardAt - sentAt
      if (delay > 0 && delay < listenFor) delays.push(delay)
    }
    await sleep(120)
  }
  return combine(delays)
}
