/** Pitch maths. MIDI numbers are used throughout: 69 = A4 = 440 Hz, +1 = one semitone. */

export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440)
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export function midiName(midi: number): string {
  const rounded = Math.round(midi)
  return `${NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`
}

/**
 * How far `sung` is from `target` in semitones, ignoring which octave.
 *
 * Someone singing a song an octave below the original is still singing the
 * right notes, so karaoke machines compare pitch within the octave. The
 * result is in the range [-6, 6): negative means flat, positive means sharp.
 */
export function semitonesOff(sung: number, target: number): number {
  const diff = sung - target
  return diff - 12 * Math.round(diff / 12)
}

/** The singer's pitch moved by whole octaves to sit next to the target bar. */
export function foldToward(sung: number, target: number): number {
  return target + semitonesOff(sung, target)
}
