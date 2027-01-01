/**
 * How loud a recording sounds, and the volumes that make a cover sit in the
 * music the way the original singer did.
 *
 * Loudness is measured the way broadcast meters measure it (ITU-R BS.1770):
 * the sound is first filtered to weigh frequencies as the ear does (bass
 * counts for less), then averaged over blocks of 0.4 s, and blocks that are
 * silent or far quieter than the rest are left out. The last part matters
 * here: a singer is silent through the intro and between verses, and an
 * average that counted those stretches would call a loud voice quiet.
 */

export const toDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity)
export const fromDb = (db: number): number => 10 ** (db / 20)

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** The two filters of BS.1770's "K" weighting, for any sample rate. */
function kFilters(sampleRate: number): [Biquad, Biquad] {
  // A shelf that lifts everything above about 1.7 kHz by 4 dB: the head's own effect.
  const shelf = (() => {
    const gain = 10 ** (3.999843853973347 / 20)
    const k = Math.tan((Math.PI * 1681.974450955533) / sampleRate)
    const q = 0.7071752369554196
    const vb = gain ** 0.4996667741545416
    const a0 = 1 + k / q + k * k
    return { b0: (gain + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - gain)) / a0, b2: (gain - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 }
  })()
  // A high-pass at about 38 Hz: rumble is not heard as loudness.
  const highPass = (() => {
    const k = Math.tan((Math.PI * 38.13547087602444) / sampleRate)
    const q = 0.5003270373238773
    const a0 = 1 + k / q + k * k
    return { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 }
  })()
  return [shelf, highPass]
}

const BLOCK_SECONDS = 0.4
/** Blocks overlap by three quarters. */
const HOP_SECONDS = 0.1
/** Blocks below this are silence, whatever the rest is like. */
const ABSOLUTE_GATE = -70
/** Blocks this far below the average of the others are left out too. */
const RELATIVE_GATE = -10

/**
 * The loudness of a recording in LUFS (0 is the loudest a full-scale sound can
 * be; music is usually around -14 to -8), or null if it is silent throughout.
 * `channels` are the recording's channels, all the same length; `from` and
 * `to` (seconds) measure only part of it.
 */
export function loudness(channels: readonly Float32Array[], sampleRate: number, from = 0, to = Infinity): number | null {
  const length = Math.min(...channels.map((channel) => channel.length))
  const first = Math.max(0, Math.round(from * sampleRate))
  const last = Math.min(length, Math.round(Math.min(to, length / sampleRate) * sampleRate))
  const hop = Math.max(1, Math.round(HOP_SECONDS * sampleRate))
  const perBlock = Math.round(BLOCK_SECONDS / HOP_SECONDS)
  const hops = Math.floor((last - first) / hop)
  if (channels.length === 0 || hops < perBlock) return null

  // The filtered sound's energy in each tenth of a second, all channels together.
  const energy = new Float64Array(hops)
  const filters = kFilters(sampleRate)
  for (const channel of channels) {
    // Each filter remembers its last two inputs and outputs.
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0
    const [s, h] = filters
    for (let index = 0; index < hops; index++) {
      let sum = 0
      const start = first + index * hop
      for (let i = start; i < start + hop; i++) {
        const x = channel[i]
        const y = s.b0 * x + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
        const v = h.b0 * y + h.b1 * u1 + h.b2 * u2 - h.a1 * v1 - h.a2 * v2
        u2 = u1
        u1 = y
        v2 = v1
        v1 = v
        sum += v * v
      }
      energy[index] += sum / hop
    }
  }

  const blocks: number[] = []
  for (let index = 0; index + perBlock <= hops; index++) {
    let sum = 0
    for (let i = 0; i < perBlock; i++) sum += energy[index + i]
    blocks.push(sum / perBlock)
  }
  const lufs = (power: number): number => -0.691 + 10 * Math.log10(power)
  const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

  const heard = blocks.filter((power) => power > 0 && lufs(power) > ABSOLUTE_GATE)
  if (heard.length === 0) return null
  const gate = lufs(mean(heard)) + RELATIVE_GATE
  const counted = heard.filter((power) => lufs(power) > gate)
  return lufs(mean(counted.length ? counted : heard))
}

/** The loudest sample of a recording, 0 to 1 (and beyond, if it clips). */
export function peakOf(channels: readonly Float32Array[]): number {
  let peak = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const value = channel[i] < 0 ? -channel[i] : channel[i]
      if (value > peak) peak = value
    }
  }
  return peak
}

/** The volume sliders' ranges, in dB. 0 leaves a sound as it was recorded. */
export const VOICE_DB = { min: -20, max: 30 }
export const MUSIC_DB = { min: -30, max: 10 }
/** With no original vocal to go by, a voice this far below the music is about where singers are mixed. */
export const USUAL_VOICE_BELOW_MUSIC = 3

export interface MixVolumes {
  /** Volumes in dB for the cover's voice and the backing music. */
  voiceDb: number
  musicDb: number
  /** What the volumes were worked out from: the song's own vocal, or a usual balance when it has none. */
  from: 'song' | 'usual'
}

const round = (db: number): number => Math.round(db * 2) / 2

/**
 * The volumes at which a cover sounds most like the original recording.
 *
 * In the original, the singer's voice was some number of dB louder or quieter
 * than the music. The music is left as it is, and the cover's voice is turned
 * up or down until it stands in the same relation to it. All three loudnesses
 * are in LUFS, as `loudness` gives them; any of them may be missing.
 *
 * A very quiet recording would need more than the voice slider can give; the
 * music is then brought down by the rest, so the balance still holds.
 */
export function matchVolumes(measured: { cover: number | null; originalVocals: number | null; music: number | null }): MixVolumes {
  const { cover, originalVocals, music } = measured
  if (cover == null) return { voiceDb: 0, musicDb: 0, from: 'usual' }
  // How loud the voice should be: as loud as the original singer's.
  const target = originalVocals ?? (music != null ? music - USUAL_VOICE_BELOW_MUSIC : null)
  if (target == null) return { voiceDb: 0, musicDb: 0, from: 'usual' }
  let voiceDb = target - cover
  let musicDb = 0
  if (voiceDb > VOICE_DB.max) {
    musicDb = Math.max(MUSIC_DB.min, VOICE_DB.max - voiceDb)
    voiceDb = VOICE_DB.max
  }
  return { voiceDb: round(Math.max(voiceDb, VOICE_DB.min)), musicDb: round(musicDb), from: originalVocals != null ? 'song' : 'usual' }
}

/** The loudest a finished mix is allowed to reach, just under full scale. */
const CEILING = 0.98

/**
 * A volume for the whole mix that keeps it from clipping: 1 when there is
 * room, less when the two sounds at their chosen volumes could add up to more
 * than full scale. It assumes their loudest moments coincide, which errs on
 * the quiet side and never on the distorted one.
 */
export function safeMaster(parts: readonly { peak: number; gain: number }[]): number {
  const worst = parts.reduce((sum, part) => sum + part.peak * part.gain, 0)
  return worst > CEILING ? CEILING / worst : 1
}
