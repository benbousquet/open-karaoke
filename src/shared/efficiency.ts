/**
 * Efficiency mode: for computers that struggle. It is a choice made in
 * Settings (off unless chosen), and it does two things.
 *
 *  - Songs are not processed while someone is singing (`mayProcess`).
 *  - The decoration is cut down (`effectsFor`): the same winter night, drawn
 *    with far less work.
 *
 * Everything here is plain arithmetic with no window and no files, so the main
 * process, the window and the tests all read the same rules.
 */

import type { StageStatus } from './types'

/**
 * Whether the song processor may work right now.
 *
 * With the mode off it always may. With it on, it waits while a song is being
 * sung, and that includes a song that is paused: whoever paused it is about to
 * carry on. The results screen is not singing, so work picks up again there.
 */
export function mayProcess(efficiency: boolean, phase: StageStatus['phase']): boolean {
  return !efficiency || (phase !== 'playing' && phase !== 'paused')
}

/** What is drawn, and how much of it. Every screen asks here instead of deciding for itself. */
export interface Effects {
  /** Nothing moves for show: either the system asks for reduced motion, or the mode is on. */
  still: boolean
  sky: {
    /** Bright stars and the fine dust of the galaxy's band. */
    stars: number
    dust: number
    flakes: number
    /** The nearest flakes as turning six-armed crystals (otherwise every flake is a soft grain). */
    crystals: boolean
    /** Snow piling up where it lands, the gusts that clear it, and the snowman they sometimes build. */
    piling: boolean
    shootingStars: boolean
    /** The sky sliding, lighting up and leaving stardust under the pointer, and the ring a click sends out. */
    pointer: boolean
    /** The sky pointing its constellations out one after another, tracing and naming them. */
    tour: boolean
    /** Frames a second; 0 means every frame the screen shows. */
    fps: number
    /** The most canvas pixels drawn per screen pixel. */
    pixelRatio: number
  }
  stage: {
    /** Stars behind the lyrics of a song with no video. */
    stars: boolean
    /** The song's own video playing behind the lyrics. Off, its cover stands there instead. */
    video: boolean
    /** Soft glows around the bar being sung, the pitch marker and the medals. */
    glow: boolean
    /** Sparks flying off a bar while it is being hit, and the rays as a medal arrives. */
    sparks: boolean
    /** The pitch map is drawn once in this many frames. Scoring still listens on every one. */
    mapEvery: number
    mapPixelRatio: number
  }
  report: {
    /** The score as solid 3D digits. Off, it is the flat digits. */
    digits3d: boolean
    /** Ice breaking, snow falling and the spinning of the digits before they land. */
    show: boolean
  }
  /** The Home page turning over its songs and scores by itself. */
  homeCycles: boolean
}

/** Everything, as the app has always drawn it. */
const FULL: Effects = {
  still: false,
  sky: { stars: 280, dust: 560, flakes: 150, crystals: true, piling: true, shootingStars: true, pointer: true, tour: true, fps: 0, pixelRatio: 2 },
  stage: { stars: true, video: true, glow: true, sparks: true, mapEvery: 1, mapPixelRatio: Infinity },
  report: { digits3d: true, show: true },
  homeCycles: true,
}

/** What efficiency mode draws instead. */
const LIGHT: Effects = {
  still: true,
  sky: { stars: 90, dust: 120, flakes: 36, crystals: false, piling: false, shootingStars: false, pointer: false, tour: false, fps: 10, pixelRatio: 1 },
  stage: { stars: false, video: false, glow: false, sparks: false, mapEvery: 2, mapPixelRatio: 1 },
  report: { digits3d: false, show: false },
  homeCycles: false,
}

export interface EfficiencyChoice {
  /** Efficiency mode is on. */
  on: boolean
  /** With the mode on, keep the song's video behind the lyrics anyway. */
  keepVideo?: boolean
}

/**
 * What to draw, given the mode and whether the system asks for reduced motion.
 *
 * Reduced motion alone keeps everything there and holds it still, as it always
 * has. Efficiency mode also takes things away.
 */
export function effectsFor(choice: EfficiencyChoice, reducedMotion = false): Effects {
  if (!choice.on) return reducedMotion ? { ...FULL, still: true, homeCycles: true } : FULL
  return { ...LIGHT, stage: { ...LIGHT.stage, video: choice.keepVideo === true } }
}

/** For the pull request and the tests: what the mode turns off, in words a person would use. */
export const EFFICIENCY_CHANGES = [
  'Songs are not processed while someone is singing',
  'Sky: a third of the stars, a quarter of the snow, ten frames a second, one canvas pixel per screen pixel',
  'Sky: no crystals, piling snow, gusts, snowman, shooting stars, pointer effects or constellation tour',
  'Menus: no blur behind panels, no blurred colour clouds, no moving aurora',
  'Singing: no stars behind the lyrics, no glows or sparks on the pitch map, the map drawn every other frame',
  'Singing: the song cover instead of its video (the video can be kept)',
  'End of song: flat digits and a still sky, no 3D, no particles',
  'Home and galaxy: nothing moves by itself',
] as const

// ---------------------------------------------------------------- noticing that the computer is struggling

/** A frame that took longer than this was late enough to see. (Two frames at 60 a second is 33 ms.) */
export const LATE_FRAME_MS = 40
/** Frames are judged a stretch at a time, each this long. */
export const STRETCH_MS = 5000
/** A stretch was rough if more than this share of it went by in late frames. */
export const ROUGH_SHARE = 0.25
/** This many rough stretches in one song, and the computer is struggling. */
export const ROUGH_STRETCHES = 4

/**
 * Watches the frames of one song and says whether the computer kept up.
 *
 * One stutter proves nothing (a song loading, a window being dragged), so it
 * takes several rough stretches in the same song. The answer is only ever used
 * to offer the mode, once; nothing is switched on by it.
 */
export class FrameWatch {
  private elapsed = 0
  private late = 0
  private rough = 0

  /** Tell it how long the frame just drawn took, in milliseconds. Frames while the song is paused or the window hidden are not its business. */
  push(frameMs: number): void {
    if (!(frameMs > 0)) return
    // A gap of seconds is the window having been hidden or the computer asleep, not slow drawing.
    if (frameMs > 2000) return
    this.elapsed += frameMs
    if (frameMs > LATE_FRAME_MS) this.late += frameMs
    if (this.elapsed < STRETCH_MS) return
    if (this.late / this.elapsed > ROUGH_SHARE) this.rough++
    this.elapsed = 0
    this.late = 0
  }

  get struggling(): boolean {
    return this.rough >= ROUGH_STRETCHES
  }
}
