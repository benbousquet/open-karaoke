/**
 * Hearing the note a singer is on, for a phone used as the microphone.
 * The phone works out the pitch itself and sends only numbers.
 */

/**
 * YIN pitch detection: find the shortest shift at which the waveform lines up
 * with itself. Returns the pitch in Hz, or null for silence or noise.
 */
export function detectPitch(samples: Float32Array, sampleRate: number): number | null {
  const half = samples.length >> 1
  const maxLag = Math.min(half - 1, Math.floor(sampleRate / 70))
  const minLag = Math.max(2, Math.floor(sampleRate / 1100))
  let energy = 0
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i]
  if (Math.sqrt(energy / samples.length) < 0.008) return null
  const normalised = new Float32Array(maxLag + 2)
  normalised[0] = 1
  let running = 0
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let difference = 0
    for (let i = 0; i < half; i++) {
      const delta = samples[i] - samples[i + lag]
      difference += delta * delta
    }
    running += difference
    normalised[lag] = running > 0 ? (difference * lag) / running : 1
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (normalised[lag] >= 0.15) continue
    while (lag + 1 <= maxLag && normalised[lag + 1] < normalised[lag]) lag++
    const curve = normalised[lag - 1] - 2 * normalised[lag] + normalised[lag + 1]
    const shift = curve !== 0 ? (0.5 * (normalised[lag - 1] - normalised[lag + 1])) / curve : 0
    return normalised[lag] < 0.2 ? sampleRate / (lag + (Math.abs(shift) < 1 ? shift : 0)) : null
  }
  return null
}

/**
 * Halve the sample rate by averaging neighbours, and report the loudest
 * sample. Half the samples is a quarter of the work for the detector, and
 * singing sits well below the frequencies this throws away.
 */
export function halve(raw: Float32Array, out: Float32Array): number {
  let peak = 0
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.5 * (raw[2 * i] + raw[2 * i + 1])
    peak = Math.max(peak, Math.abs(out[i]))
  }
  return peak
}
