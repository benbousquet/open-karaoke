/**
 * Soft guide notes for the warm-ups.
 *
 * Each is a pluck: it sounds at once and has died away within half a second.
 * That is deliberate. The microphone hears the speakers too, and a guide note
 * still ringing would be taken for the singer's voice, on pitch by definition.
 */
export class Tones {
  private readonly out: GainNode
  private readonly sounding = new Set<OscillatorNode>()

  constructor(
    private readonly context: AudioContext,
    volume = 0.55,
  ) {
    this.out = context.createGain()
    this.out.gain.value = volume
    this.out.connect(context.destination)
  }

  /**
   * @param midi   the note (60 is middle C)
   * @param at     when, on the audio clock
   * @param length how long until it is silent, in seconds
   * @param loud   0-1; chords are played softer than single notes
   */
  pluck(midi: number, at: number, length = 0.42, loud = 1): void {
    const hz = 440 * 2 ** ((midi - 69) / 12)
    const envelope = this.context.createGain()
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(0.5 * loud, at + 0.008)
    envelope.gain.exponentialRampToValueAtTime(0.0008, at + length)
    envelope.connect(this.out)
    // A triangle with a quiet octave above it: rounder than a beep, clearer than a sine.
    for (const [multiple, level, shape] of [
      [1, 1, 'triangle'],
      [2, 0.22, 'sine'],
    ] as const) {
      const voice = this.context.createOscillator()
      const part = this.context.createGain()
      voice.type = shape
      voice.frequency.value = hz * multiple
      part.gain.value = level
      voice.connect(part).connect(envelope)
      voice.start(at)
      voice.stop(at + length + 0.02)
      this.sounding.add(voice)
      voice.onended = () => this.sounding.delete(voice)
    }
  }

  /** Silence everything, sounding or still to come. */
  hush(): void {
    for (const voice of this.sounding) {
      try {
        voice.stop()
      } catch {
        // already finished
      }
    }
    this.sounding.clear()
  }
}
