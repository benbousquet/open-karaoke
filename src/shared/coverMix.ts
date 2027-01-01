/**
 * Lining a recorded voice up with the music it was sung to.
 *
 * Two things are worked out here. While singing: where in the song each
 * captured block of sound belongs, so the recording is laid down on the
 * song's own clock (a pause leaves no gap, going back overwrites). When
 * saving: how far the voice has to be moved to sit on the beat, because it
 * reached the computer late.
 */

/** One stretch of uninterrupted playing, on the audio engine's clock. */
export interface PlaySegment {
  /** The engine's time when it began, in seconds. */
  at: number
  /** The place in the song it began from, in seconds. */
  offset: number
  /** The engine's time when it stopped; Infinity while it is still going. */
  until: number
}

/**
 * Which sample of the song's timeline the engine's sample number `frame`
 * belongs to, or -1 if the song was not playing then. Whole numbers
 * throughout, so blocks that follow each other in time land exactly end to
 * end. The newest stretch is tried first: after a seek, the old and new
 * stretches can both claim the 50 ms it takes the music to start again.
 */
export function timelineIndex(segments: readonly PlaySegment[], frame: number, sampleRate: number): number {
  for (let index = segments.length - 1; index >= 0; index--) {
    const segment = segments[index]
    const from = Math.round(segment.at * sampleRate)
    if (frame < from) continue
    if (segment.until !== Infinity && frame >= Math.round(segment.until * sampleRate)) continue
    return frame - from + Math.round(segment.offset * sampleRate)
  }
  return -1
}

/** The pitch detector listens to this many samples at a time. */
export const PITCH_WINDOW_SAMPLES = 4096

/**
 * How late the recorded voice is against the music, in seconds.
 *
 * The singer hears the music after it has left the computer (the output
 * latency), and their voice takes a while to come back in (the microphone
 * delay). When that delay was learned from singing, it also counts the pitch
 * detector's own lateness, half its window, which the sound itself does not
 * have: that part is taken off again.
 */
export function voiceLagSeconds(recorded: { micDelayMs: number; outputLatencyMs: number; sampleRate: number; learnedFromSinging: boolean }): number {
  const detector = recorded.learnedFromSinging ? PITCH_WINDOW_SAMPLES / 2 / recorded.sampleRate : 0
  return Math.max(0, (recorded.micDelayMs + recorded.outputLatencyMs) / 1000 - detector)
}

/** How a saved cover is laid out: every time is in seconds. */
export interface MixPlan {
  /** How long the finished file is. */
  length: number
  /** Where in the music's recording the file begins. */
  musicFrom: number
  /** When the voice comes in, counted from the start of the file. */
  voiceAt: number
  /** How much of the start of the voice recording is left out. */
  voiceSkip: number
  /** The length of the fade at the end; 0 when the file runs to the end of the song. */
  fade: number
}

/** A run that stopped early keeps this much music after the last of the voice, fading out over `FADE_SECONDS`. */
const TAIL_SECONDS = 4
const FADE_SECONDS = 3

/**
 * Lay the voice over the music.
 *
 * The file covers the part of the recording that is the song (its `span`, or
 * all of it). The voice goes where it was captured, moved earlier by `lag`.
 * Voice from before the song's start is left out. If the singing stopped
 * well before the end, so does the file.
 */
export function planMix(cover: { songStart: number; seconds: number }, lag: number, music: { seconds: number; span?: { start: number; end: number } | null }): MixPlan {
  const from = Math.min(Math.max(music.span?.start ?? 0, 0), music.seconds)
  const to = Math.min(Math.max(music.span?.end ?? music.seconds, from), music.seconds)
  const shift = cover.songStart - lag - from
  const voiceAt = Math.max(shift, 0)
  const voiceSkip = Math.min(Math.max(-shift, 0), cover.seconds)
  const voiceEnd = voiceAt + cover.seconds - voiceSkip
  const whole = to - from
  const early = voiceEnd + TAIL_SECONDS < whole
  return { length: early ? voiceEnd + TAIL_SECONDS : whole, musicFrom: from, voiceAt, voiceSkip, fade: early ? FADE_SECONDS : 0 }
}

/** The voice by itself: the recording from its first sample to its last. */
export function planVoiceOnly(cover: { seconds: number }): MixPlan {
  return { length: cover.seconds, musicFrom: 0, voiceAt: 0, voiceSkip: 0, fade: 0 }
}
