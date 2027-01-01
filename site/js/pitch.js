// Hearing a note: the microphone's sound is looked at inside the page, a pitch
// is worked out from it, and the sound itself goes nowhere and is not kept.

export const midiFromHz = (hz) => 69 + 12 * Math.log2(hz / 440)

/**
 * The pitch in a stretch of sound, in Hz, or null if there is no clear note.
 * Autocorrelation: how well the wave matches itself shifted along by each lag.
 */
export function pitchOf(wave, sampleRate) {
  let energy = 0
  for (let index = 0; index < wave.length; index++) energy += wave[index] * wave[index]
  if (Math.sqrt(energy / wave.length) < 0.012) return null
  // Voices: roughly 70 Hz to 1000 Hz.
  const shortest = Math.floor(sampleRate / 1000)
  const longest = Math.min(Math.floor(sampleRate / 70), wave.length >> 1)
  const span = wave.length - longest
  const match = new Float32Array(longest + 2)
  let best = -1
  let bestLag = -1
  for (let lag = shortest; lag <= longest + 1; lag++) {
    let sum = 0
    let power = 0
    for (let index = 0; index < span; index++) {
      sum += wave[index] * wave[index + lag]
      power += wave[index] * wave[index] + wave[index + lag] * wave[index + lag]
    }
    match[lag] = power > 0 ? (2 * sum) / power : 0
  }
  // The first strong peak, not the strongest: a later one is an octave too low.
  for (let lag = shortest + 1; lag <= longest; lag++) {
    if (match[lag] > match[lag - 1] && match[lag] >= match[lag + 1] && match[lag] > best) {
      if (best > 0.8 && match[lag] < best + 0.08) continue
      best = match[lag]
      bestLag = lag
      if (best > 0.93) break
    }
  }
  if (bestLag < 0 || best < 0.6) return null
  // Between the samples: fit a curve through the peak and its neighbours.
  const before = match[bestLag - 1]
  const after = match[bestLag + 1]
  const bend = before - 2 * best + after
  const shift = bend ? (0.5 * (before - after)) / bend : 0
  return sampleRate / (bestLag + shift)
}

/** Opens the microphone (the browser asks first). `pitch()` gives the note being sung now; `close()` lets go of it. */
export async function listen(audio) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  await audio.resume()
  const source = audio.createMediaStreamSource(stream)
  const analyser = audio.createAnalyser()
  analyser.fftSize = 2048
  // Connected to the analyser only: the microphone is never played back or sent anywhere.
  source.connect(analyser)
  const wave = new Float32Array(analyser.fftSize)
  return {
    pitch() {
      analyser.getFloatTimeDomainData(wave)
      return pitchOf(wave, audio.sampleRate)
    },
    close() {
      source.disconnect()
      for (const track of stream.getTracks()) track.stop()
    },
  }
}
