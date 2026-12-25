/**
 * How a star flickers and how one is painted. Every sky in the app (the menus,
 * the singing screen, the results) draws its stars through here, so they all
 * glimmer the same way.
 *
 * A real star seems to glimmer because the air between it and the eye is never
 * still. Two things are copied from that: its brightness wanders on two slow
 * waves that never line up the same way twice, and every so often it catches
 * the light for a moment and flashes, throwing out rays.
 */

/** How long one flash lasts, in seconds. */
const GLINT_SECONDS = 0.8
const TAU = Math.PI * 2

export interface Glimmer {
  phase: number
  speed: number
  /** When the next flash is due (seconds on the page's clock); -1 until first asked. */
  next: number
  /** When the flash in progress began, or -1. */
  started: number
  /** The first wait, so that the stars do not all flash together when the sky appears. */
  wait: number
  /** Brightness now, 0-1. Set by `glimmer`. */
  shine: number
  /** How far into a flash this star is: 0 none, 1 its peak. Set by `glimmer`. */
  glint: number
}

export function makeGlimmer(random: () => number): Glimmer {
  return { phase: random() * TAU, speed: 0.5 + random() * 1.6, next: -1, started: -1, wait: 0.5 + random() * 14, shine: 0.6, glint: 0 }
}

/**
 * Work out a star's brightness for this frame; the answer is left on the star
 * itself (`shine`, `glint`) so that nothing is allocated per frame.
 * @param flashes whether this star is big enough to flash at all
 */
export function glimmer(star: Glimmer, seconds: number, flashes = true): void {
  const wave = 0.52 + 0.3 * Math.sin(seconds * star.speed + star.phase) + 0.18 * Math.sin(seconds * star.speed * 2.63 + star.phase * 1.7)
  let glint = 0
  if (flashes) {
    if (star.next < 0) star.next = seconds + star.wait
    if (star.started < 0 && seconds >= star.next) star.started = seconds
    if (star.started >= 0) {
      const progress = (seconds - star.started) / GLINT_SECONDS
      if (progress >= 1) {
        star.started = -1
        star.next = seconds + 3 + Math.random() * 10
      } else glint = Math.sin(Math.PI * progress) ** 2
    }
  }
  star.glint = glint
  star.shine = Math.min(Math.max(wave + glint * 0.6, 0.12), 1)
}

/** A soft round glow in each colour asked for, drawn once and stamped wherever a star needs one. */
const sprites = new Map<string, HTMLCanvasElement>()
function glow(tint: string): HTMLCanvasElement {
  let sprite = sprites.get(tint)
  if (!sprite) {
    sprite = document.createElement('canvas')
    sprite.width = sprite.height = 64
    const c = sprite.getContext('2d')!
    const light = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    light.addColorStop(0, `rgba(${tint},0.9)`)
    light.addColorStop(0.16, `rgba(${tint},0.3)`)
    light.addColorStop(0.5, `rgba(${tint},0.07)`)
    light.addColorStop(1, `rgba(${tint},0)`)
    c.fillStyle = light
    c.fillRect(0, 0, 64, 64)
    sprites.set(tint, sprite)
  }
  return sprite
}

/**
 * Paint one star: a halo, a core, and rays if it is bright enough or flashing.
 * Leaves `globalAlpha` changed; the caller sets it again before drawing anything else.
 *
 * @param tint  the colour as "r,g,b"
 * @param alpha brightness, 0-1
 * @param glint how far into a flash the star is, 0-1
 * @param rays  whether it throws rays even when not flashing
 */
export function paintStar(c: CanvasRenderingContext2D, x: number, y: number, radius: number, alpha: number, tint: string, glint = 0, rays = false): void {
  if (alpha <= 0.01) return
  // The faintest stars are a dot and nothing more.
  if (radius < 0.8 && glint === 0) {
    c.globalAlpha = alpha
    c.fillStyle = `rgb(${tint})`
    c.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    return
  }
  const halo = radius * (4.5 + glint * 6)
  c.globalAlpha = Math.min(1, alpha * (0.55 + glint * 0.45))
  c.drawImage(glow(tint), x - halo, y - halo, halo * 2, halo * 2)

  c.globalAlpha = Math.min(1, alpha + glint * 0.5)
  c.fillStyle = glint > 0.35 ? '#ffffff' : `rgb(${tint})`
  c.beginPath()
  c.arc(x, y, radius * (1 + glint * 0.35), 0, TAU)
  c.fill()

  const reach = radius * ((rays ? 3.5 + alpha * 3 : 0) + glint * 9)
  if (reach < 2) return
  // Four tapered rays: one thin diamond lying down and one standing up.
  const thin = Math.max(radius * 0.3, 0.5)
  c.globalAlpha = Math.min(1, alpha * 0.7 + glint * 0.5)
  c.fillStyle = `rgb(${tint})`
  c.beginPath()
  c.moveTo(x - reach, y)
  c.lineTo(x, y - thin)
  c.lineTo(x + reach, y)
  c.lineTo(x, y + thin)
  c.closePath()
  c.moveTo(x, y - reach)
  c.lineTo(x + thin, y)
  c.lineTo(x, y + reach)
  c.lineTo(x - thin, y)
  c.closePath()
  c.fill()
  if (glint < 0.15) return
  // While it flashes, four shorter rays on the diagonals as well.
  const slant = reach * 0.4 * glint * Math.SQRT1_2
  const edge = thin * 0.7
  c.globalAlpha = glint * 0.7
  c.beginPath()
  c.moveTo(x - slant, y - slant)
  c.lineTo(x + edge, y - edge)
  c.lineTo(x + slant, y + slant)
  c.lineTo(x - edge, y + edge)
  c.closePath()
  c.moveTo(x + slant, y - slant)
  c.lineTo(x + edge, y + edge)
  c.lineTo(x - slant, y + slant)
  c.lineTo(x - edge, y - edge)
  c.closePath()
  c.fill()
}
