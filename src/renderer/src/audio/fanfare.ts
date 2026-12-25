/**
 * The sounds of the results screen, made from scratch with oscillators and
 * noise so the app needs no sound files.
 */

function noise(context: AudioContext, seconds: number): AudioBufferSourceNode {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const source = context.createBufferSource()
  source.buffer = buffer
  return source
}

/** A snare roll that tightens and swells until `seconds` have passed. */
export function drumRoll(context: AudioContext, seconds: number, volume: number): void {
  const start = context.currentTime + 0.02
  let at = 0
  while (at < seconds) {
    const progress = at / seconds
    const hit = noise(context, 0.05)
    const band = context.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = 1800
    band.Q.value = 0.8
    const gain = context.createGain()
    const level = volume * (0.25 + 0.75 * progress)
    gain.gain.setValueAtTime(level, start + at)
    gain.gain.exponentialRampToValueAtTime(0.001, start + at + 0.045)
    hit.connect(band).connect(gain).connect(context.destination)
    hit.start(start + at)
    at += 0.07 - 0.035 * progress // strokes get closer together
  }
}

/** One tick as a digit locks into place. */
export function tick(context: AudioContext, volume: number, step: number): void {
  const at = context.currentTime
  const tone = context.createOscillator()
  const gain = context.createGain()
  tone.type = 'triangle'
  tone.frequency.value = 660 * 2 ** (step / 12)
  gain.gain.setValueAtTime(volume, at)
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.12)
  tone.connect(gain).connect(context.destination)
  tone.start(at)
  tone.stop(at + 0.13)
}

/** The reveal: a cymbal crash under a bright chord. `grand` adds a higher voicing. */
export function crash(context: AudioContext, volume: number, grand: boolean): void {
  const at = context.currentTime
  const cymbal = noise(context, 1.6)
  const high = context.createBiquadFilter()
  high.type = 'highpass'
  high.frequency.value = 5000
  const wash = context.createGain()
  wash.gain.setValueAtTime(volume * 0.8, at)
  wash.gain.exponentialRampToValueAtTime(0.001, at + 1.5)
  cymbal.connect(high).connect(wash).connect(context.destination)
  cymbal.start(at)

  // C major, spread over two octaves; `grand` tops it with the octave above.
  const chord = [261.63, 329.63, 392.0, 523.25, ...(grand ? [659.25, 783.99, 1046.5] : [])]
  chord.forEach((frequency, index) => {
    const tone = context.createOscillator()
    const gain = context.createGain()
    tone.type = index % 2 ? 'triangle' : 'sawtooth'
    tone.frequency.value = frequency
    const begin = at + index * 0.018
    gain.gain.setValueAtTime(0.0001, begin)
    gain.gain.exponentialRampToValueAtTime((volume * 0.35) / chord.length + 0.02 * volume, begin + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, begin + (grand ? 1.8 : 1.1))
    tone.connect(gain).connect(context.destination)
    tone.start(begin)
    tone.stop(begin + 2)
  })
}
