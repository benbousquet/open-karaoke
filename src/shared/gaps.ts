import type { LyricLine } from './types'

/**
 * The long waits in a song: the intro before the first line, and interludes
 * between verses. Both the singing screen and the phone remote offer to skip
 * them, so the rule for what counts lives here.
 */

/** A wait shorter than this is not worth a button. */
export const LONG_WAIT_SECONDS = 9
/** Skipping lands this long before the next line, enough to breathe and find the note. */
export const RUN_UP_SECONDS = 4

export interface Wait {
  kind: 'intro' | 'interlude'
  /** Where skipping it lands, in seconds of the recording. */
  to: number
}

/**
 * The wait the song is in at `time`, if it is long and there is still enough
 * of it left to be worth skipping; otherwise null.
 * @param from where the song starts (not zero for a video whose opening is skipped)
 */
export function waitAt(lines: LyricLine[], time: number, from = 0): Wait | null {
  const next = lines.findIndex((line) => line.end > time)
  if (next < 0) return null
  const line = lines[next]
  const since = next === 0 ? from : lines[next - 1].end
  if (time < since || line.start - since < LONG_WAIT_SECONDS) return null
  const to = line.start - RUN_UP_SECONDS
  // With two seconds or less to gain, the button would be gone before it could be pressed.
  if (to - time < 2) return null
  return { kind: next === 0 ? 'intro' : 'interlude', to }
}
