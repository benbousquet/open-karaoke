/**
 * Slowed playback: the time arithmetic.
 *
 * Practice can play a song slower without changing its pitch. The slowed
 * sound is a stretched copy of the recording, so there are two clocks: the
 * song's own (what the lyrics and notes are written in) and the stretched
 * copy's. `tempo` is the speed as a share of the original: 0.75 plays three
 * quarters as fast, and one second of the song lasts 1 / 0.75 seconds.
 */

/** The speeds Practice offers, as percentages, slowest first. */
export const TEMPO_PERCENTS = [50, 60, 75, 85, 100] as const
export type TempoPercent = (typeof TEMPO_PERCENTS)[number]

/** Whether `value` is one of the speeds on offer. */
export function isTempoPercent(value: unknown): value is TempoPercent {
  return (TEMPO_PERCENTS as readonly unknown[]).includes(value)
}

/** The next speed down (`by` = -1) or up (+1) from `percent`, staying within those on offer. */
export function stepTempo(percent: number, by: number): TempoPercent {
  let nearest = 0
  TEMPO_PERCENTS.forEach((each, index) => {
    if (Math.abs(each - percent) < Math.abs(TEMPO_PERCENTS[nearest] - percent)) nearest = index
  })
  return TEMPO_PERCENTS[Math.min(Math.max(nearest + Math.sign(by), 0), TEMPO_PERCENTS.length - 1)]
}

/** Seconds of the stretched copy that `songSeconds` of the song take up. */
export const toSlowed = (songSeconds: number, tempo: number): number => songSeconds / tempo

/** Seconds of the song that `slowedSeconds` of the stretched copy cover. */
export const toSong = (slowedSeconds: number, tempo: number): number => slowedSeconds * tempo

/**
 * Where in the song the music is, `clock` being the audio engine's time now.
 * The music began from `offset` (song seconds) at the engine's time `when`.
 */
export function songTimeAt(started: { when: number; offset: number }, clock: number, tempo: number): number {
  return started.offset + (clock - started.when) * tempo
}

/**
 * Where to start a recorded voice so that it lines up with the music again.
 *
 * The voice was recorded onto the stretched copy's clock, beginning at
 * `voiceStart`, and reached the computer `lag` seconds late. The music is
 * about to start from `musicFrom` on that same clock. Returns how much of the
 * voice to skip, and how long to wait before starting it (one of the two is 0).
 */
export function voiceCue(voiceStart: number, lag: number, musicFrom: number): { skip: number; wait: number } {
  const into = musicFrom - voiceStart + lag
  return into >= 0 ? { skip: into, wait: 0 } : { skip: 0, wait: -into }
}
