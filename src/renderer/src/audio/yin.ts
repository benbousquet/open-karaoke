/**
 * YIN pitch detection (de Cheveigné & Kawahara, 2002).
 *
 * A sung note repeats its waveform every period. YIN slides a copy of the
 * signal against itself and looks for the smallest shift ("lag") at which the
 * two line up again. That lag is the period; sample rate / lag is the pitch.
 */

export interface PitchReading {
  hz: number
  /** 0-1; how cleanly the waveform repeats. Breathy or noisy input scores low. */
  clarity: number
}

export interface YinOptions {
  minHz?: number
  maxHz?: number
  /** Lower = stricter about what counts as a pitch. */
  threshold?: number
  /** Input quieter than this (RMS) is treated as silence. */
  silence?: number
}

let scratch = new Float32Array(0)

export function detectPitch(samples: Float32Array, sampleRate: number, options: YinOptions = {}): PitchReading | null {
  const { minHz = 70, maxHz = 1100, threshold = 0.15, silence = 0.008 } = options
  const window = samples.length >> 1
  const maxLag = Math.min(window - 1, Math.floor(sampleRate / minHz))
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  if (maxLag <= minLag) return null

  let energy = 0
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i]
  if (Math.sqrt(energy / samples.length) < silence) return null

  // Step 1+2: difference at each lag, normalised by the running average so
  // that lag 0 (always a perfect match) doesn't win by default.
  if (scratch.length < maxLag + 2) scratch = new Float32Array(maxLag + 2)
  const normalised = scratch
  normalised[0] = 1
  let runningSum = 0
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let difference = 0
    for (let i = 0; i < window; i++) {
      const delta = samples[i] - samples[i + lag]
      difference += delta * delta
    }
    runningSum += difference
    normalised[lag] = runningSum > 0 ? (difference * lag) / runningSum : 1
  }

  // Step 3: the first dip below the threshold, followed down to its bottom.
  // Taking the first (not the deepest) avoids answering an octave too low.
  let best = -1
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (normalised[lag] < threshold) {
      while (lag + 1 <= maxLag && normalised[lag + 1] < normalised[lag]) lag++
      best = lag
      break
    }
  }
  if (best < 0) return null

  // Step 4: the true period usually falls between two samples; fit a parabola.
  const before = normalised[best - 1]
  const at = normalised[best]
  const after = normalised[best + 1]
  const curve = before - 2 * at + after
  const shift = curve !== 0 ? (0.5 * (before - after)) / curve : 0
  const period = best + (Math.abs(shift) < 1 ? shift : 0)

  return { hz: sampleRate / period, clarity: 1 - at }
}

/** Halve the sample rate by averaging pairs. Singing sits far below the lost frequencies. */
export function halve(input: Float32Array, output: Float32Array): Float32Array {
  const length = Math.min(output.length, input.length >> 1)
  for (let i = 0; i < length; i++) output[i] = 0.5 * (input[2 * i] + input[2 * i + 1])
  return output
}
