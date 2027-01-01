/**
 * How late a copy of a sound is, worked out from the two sounds themselves.
 *
 * A watch party sends the app's sound by picking it up again on its way to
 * the speakers, and that pick-up takes time: what comes back is what the app
 * played a moment ago. A viewer drawing the singing screen itself needs to
 * know how long (see src/shared/stageFeed.ts), and only the host can measure
 * it: it has both the sound as played and the sound as picked up.
 *
 * Nothing is added to the music to do this. The two are compared as they
 * are: the loudness of each is followed a millisecond at a time, and the copy
 * is slid back along the original until their rises and falls line up.
 */

/** The steps the loudness is followed in, in milliseconds. The answer is no finer than this. */
const STEP_MS = 1
/** The rises and falls have to line up at least this well (1 is perfectly) for the answer to be believed. */
const SURE = 0.5

/** How loud a sound is, step by step: the average size of its samples in each step. */
export function loudness(samples: Float32Array, perStep: number): Float32Array {
  const steps = Math.floor(samples.length / perStep)
  const out = new Float32Array(steps)
  for (let step = 0; step < steps; step++) {
    let sum = 0
    for (let index = step * perStep, end = index + perStep; index < end; index++) sum += Math.abs(samples[index])
    out[step] = sum / perStep
  }
  return out
}

/** How the loudness changes from each step to the next. Rises and falls are what two copies of a sound are matched by. */
function changes(levels: Float32Array): Float32Array {
  const out = new Float32Array(Math.max(levels.length - 1, 0))
  for (let index = 0; index < out.length; index++) out[index] = levels[index + 1] - levels[index]
  return out
}

/**
 * How many milliseconds `back` runs behind `sent`, or null if that cannot be
 * told (silence, or nothing in the two that lines up).
 *
 * Both are the same stretch of time, ending at the same instant, at
 * `sampleRate`. `back` is taken to be `sent` delayed by somewhere between
 * nothing and `mostMs`.
 */
export function lagBetween(sent: Float32Array, back: Float32Array, sampleRate: number, mostMs = 300): number | null {
  const perStep = Math.round((sampleRate * STEP_MS) / 1000)
  if (perStep < 1 || sent.length !== back.length) return null
  const original = changes(loudness(sent, perStep))
  const copy = changes(loudness(back, perStep))
  const most = Math.min(Math.round(mostMs / STEP_MS), Math.floor(original.length / 2))
  if (most < 1) return null
  let best = -1
  let bestLag = -1
  for (let lag = 0; lag <= most; lag++) {
    // The copy at each step, against the original `lag` steps earlier.
    let both = 0
    let originals = 0
    let copies = 0
    for (let step = lag; step < copy.length; step++) {
      const a = original[step - lag]
      const b = copy[step]
      both += a * b
      originals += a * a
      copies += b * b
    }
    if (originals < 1e-9 || copies < 1e-9) continue
    const match = both / Math.sqrt(originals * copies)
    if (match > best) {
      best = match
      bestLag = lag
    }
  }
  return best >= SURE ? bestLag * STEP_MS : null
}

/** A steady figure from readings that wobble: the middle one of the latest few, in whole milliseconds. */
export class LagReadings {
  private readonly readings: number[] = []

  constructor(private readonly keep = 9) {}

  add(ms: number | null): void {
    if (ms == null) return
    this.readings.push(ms)
    if (this.readings.length > this.keep) this.readings.shift()
  }

  /** Null until there are a few to go by. */
  get value(): number | null {
    if (this.readings.length < 3) return null
    const sorted = [...this.readings].sort((a, b) => a - b)
    return Math.round(sorted[sorted.length >> 1])
  }
}
