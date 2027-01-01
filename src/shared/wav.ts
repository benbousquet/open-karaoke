/**
 * WAV files: the plainest sound file there is, a short header followed by the
 * samples themselves. Every program that plays sound reads it, and writing
 * one needs no encoder, so it is how sound travels inside the app.
 */

const HEADER_BYTES = 44

/** Write channels of samples (-1 to 1) as a 16-bit WAV file. */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const count = channels.length
  const frames = count ? Math.min(...channels.map((channel) => channel.length)) : 0
  const dataBytes = frames * count * 2
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes)
  const view = new DataView(buffer)
  const word = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i))
  }
  word(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  word(8, 'WAVE')
  word(12, 'fmt ')
  view.setUint32(16, 16, true) // the size of this part
  view.setUint16(20, 1, true) // plain samples, not compressed
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * count * 2, true) // bytes a second
  view.setUint16(32, count * 2, true) // bytes a frame
  view.setUint16(34, 16, true) // bits a sample
  word(36, 'data')
  view.setUint32(40, dataBytes, true)

  const out = new Int16Array(buffer, HEADER_BYTES)
  for (let channel = 0; channel < count; channel++) {
    const samples = channels[channel]
    for (let i = 0; i < frames; i++) {
      const value = samples[i] < -1 ? -1 : samples[i] > 1 ? 1 : samples[i]
      out[i * count + channel] = Math.round(value * 32767)
    }
  }
  return buffer
}

export interface WavInfo {
  channels: number
  sampleRate: number
  seconds: number
}

/**
 * Read the header of a WAV file made by `encodeWav`, or return null if the
 * bytes are anything else. The main process uses this to make sure what the
 * window hands it to store really is a sound file.
 */
export function readWavHeader(bytes: ArrayBuffer | Uint8Array): WavInfo | null {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (data.byteLength < HEADER_BYTES) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const word = (at: number): string => String.fromCharCode(data[at], data[at + 1], data[at + 2], data[at + 3])
  if (word(0) !== 'RIFF' || word(8) !== 'WAVE' || word(12) !== 'fmt ' || word(36) !== 'data') return null
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  if (view.getUint16(20, true) !== 1 || view.getUint16(34, true) !== 16 || channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 192000) return null
  const dataBytes = view.getUint32(40, true)
  if (dataBytes !== data.byteLength - HEADER_BYTES) return null
  return { channels, sampleRate, seconds: dataBytes / (channels * 2) / sampleRate }
}
