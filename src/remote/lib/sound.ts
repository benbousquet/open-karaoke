/** The sums behind the Sound screen: meters, the key scale, and where the song has got to. */
import type { StageStatus } from '@shared/types'

/** Whether there is a song for the controls to act on. */
export const isLive = (stage: Pick<StageStatus, 'phase'>): boolean => stage.phase === 'playing' || stage.phase === 'paused'

/** How many of a meter's ten bars are lit for a volume from 0 to 1. */
export const litBars = (volume: number | undefined): number => Math.round((volume ?? 0) * 10)

/** The dots of the key scale, from six below the original to six above. */
export const KEY_STEPS = Array.from({ length: 13 }, (_, index) => index - 6)

/**
 * How one dot of the key scale is drawn when the key is `key`: `on` marks the
 * key itself, and `between` the dots lying between it and the original.
 */
export function keyDot(step: number, key: number): { on: boolean; between: boolean } {
  return {
    on: step === key,
    between: key !== 0 && step !== key && step !== 0 && Math.sign(step) === Math.sign(key) && Math.abs(step) < Math.abs(key),
  }
}

/** The button presses that take the key back to the original: one per semitone. */
export function stepsToOriginal(key: number): ('keyUp' | 'keyDown')[] {
  return Array.from({ length: Math.abs(key) }, () => (key > 0 ? 'keyDown' : 'keyUp'))
}

/**
 * Where the song is now, in seconds. The computer reports the position only
 * every few seconds; in between the phone counts on by itself (`sinceSeconds`
 * since the last report), but only while the song is actually playing.
 */
export function songPosition(stage: Pick<StageStatus, 'phase' | 'time' | 'duration'>, sinceSeconds: number): number {
  const length = stage.duration || 0
  if (!isLive(stage) || !length) return 0
  const since = stage.phase === 'playing' ? sinceSeconds : 0
  return Math.min(Math.max((stage.time || 0) + since, 0), length)
}
