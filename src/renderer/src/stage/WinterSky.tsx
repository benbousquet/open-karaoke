import { useEffect, useRef } from 'react'
import { crystal, grain } from '../Sky'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from '../starlight'

/** A small repeatable random-number source, so the night looks the same every time. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

interface Twinkle {
  x: number
  y: number
  depth: number
  /** One of the few bright enough to throw rays. */
  rays: boolean
  light: Glimmer
}

/** One flake of the snowfall. Near flakes are bigger and faster; the nearest are crystals. */
interface Flake {
  x: number
  y: number
  size: number
  depth: number
  phase: number
  sway: number
}

interface Meteor {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  span: number
  tint: string
  width: number
}

const METEOR_TINTS = ['255,255,255', '190,225,255', '200,255,232']
/** The aurora is painted small and stretched: that is what makes it soft, and cheap. */
const AURORA_WIDTH = 288
const AURORA_HEIGHT = 168
const AURORA_STRIPS = 72
/** Where the sun comes up, as a share of the window's width: in the open stretch of snow, clear of the tiles and the buttons. */
const SUN_AT = 0.68

/** The night itself: midnight blue, deepest at the top and at the ground. Drawn once. */
function paintNight(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')!
  const sky = c.createLinearGradient(width * 0.2, 0, width * 0.8, height)
  sky.addColorStop(0, '#0a2444')
  sky.addColorStop(0.45, '#071b35')
  sky.addColorStop(1, '#030b17')
  c.fillStyle = sky
  c.fillRect(0, 0, width, height)
  // Two pools of paler blue, so the dark is not flat.
  for (const [x, y, reach, tint] of [
    [0.82, 0.18, 0.6, 'rgba(56, 128, 214, 0.26)'],
    [0.12, 0.7, 0.5, 'rgba(40, 104, 190, 0.2)'],
  ] as const) {
    const pool = c.createRadialGradient(x * width, y * height, 0, x * width, y * height, reach * Math.max(width, height))
    pool.addColorStop(0, tint)
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)')
    c.fillStyle = pool
    c.fillRect(0, 0, width, height)
  }
  return canvas
}

/** One upright ray of the aurora: brightest just above its lower edge, fading out upward. */
function paintRay(low: string, high: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 64
  const c = canvas.getContext('2d')!
  const ray = c.createLinearGradient(0, 0, 0, 64)
  ray.addColorStop(0, `rgba(${high}, 0)`)
  ray.addColorStop(0.5, `rgba(${high}, 0.3)`)
  ray.addColorStop(0.86, `rgba(${low}, 1)`)
  ray.addColorStop(1, `rgba(${low}, 0)`)
  c.fillStyle = ray
  c.fillRect(0, 0, 2, 64)
  return canvas
}

/** The glow of the low sun, drawn once and stamped larger or fainter as it rises. */
function paintSunGlow(): HTMLCanvasElement {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  const glow = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  glow.addColorStop(0, 'rgba(255, 233, 168, 0.85)')
  glow.addColorStop(0.18, 'rgba(255, 200, 97, 0.42)')
  glow.addColorStop(0.5, 'rgba(247, 162, 60, 0.12)')
  glow.addColorStop(1, 'rgba(247, 162, 60, 0)')
  c.fillStyle = glow
  c.fillRect(0, 0, size, size)
  return canvas
}

/** How high the far and the near drift stand at `x` (0-1 across the window), as a share of its height. */
const farCrest = (x: number) => 0.835 + 0.03 * Math.sin(x * 4.1 + 0.6) + 0.012 * Math.sin(x * 11 + 2)
const nearCrest = (x: number) => 0.915 + 0.028 * Math.sin(x * 3.2 + 3.4) + 0.01 * Math.sin(x * 9.5 + 1)

/**
 * Two drifts of snow along the bottom, by night: a pale rim where the light
 * catches the crest, and dark below it so that what is laid over them can be read.
 */
function paintDrifts(width: number, height: number, ratio: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(Math.round(width * ratio), 1)
  canvas.height = Math.max(Math.round(height * ratio), 1)
  const c = canvas.getContext('2d')!
  c.scale(ratio, ratio)
  const drift = (crest: (x: number) => number, rim: string, body: string, foot: string, depth: number) => {
    c.beginPath()
    c.moveTo(0, height)
    for (let x = 0; x <= width + 8; x += 8) c.lineTo(x, crest(x / width) * height)
    c.lineTo(width, height)
    c.closePath()
    const top = crest(0.5) * height - 0.04 * height
    const fill = c.createLinearGradient(0, top, 0, top + depth)
    fill.addColorStop(0, rim)
    fill.addColorStop(0.32, body)
    fill.addColorStop(1, foot)
    c.fillStyle = fill
    c.fill()
  }
  drift(farCrest, 'rgba(104, 156, 208, 0.62)', 'rgba(38, 78, 124, 0.7)', 'rgba(10, 30, 56, 0.86)', height * 0.16)
  drift(nearCrest, 'rgba(176, 212, 242, 0.7)', 'rgba(52, 96, 144, 0.82)', 'rgba(7, 22, 42, 0.96)', height * 0.13)
  return canvas
}

/**
 * The night behind the score: the longest one of the year.
 *
 * Snow falls over two drifts, stars glimmer, and an aurora hangs across the
 * top of the sky. While the digits spin it is all held back. When the score
 * lands (`bright`) the aurora surges, a gust goes through the snow, and the
 * low solstice sun comes up behind the far drift: the one warm light on the
 * screen, and the better the score the higher it rises.
 *
 * @param sun how far the sun comes up once the score is in, 0-1
 */
export function WinterSky({ bright, sun }: { bright: boolean; sun: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef({ bright, sun })
  live.current = { bright, sun }

  useEffect(() => {
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const random = seeded(1221)
    const stars: Twinkle[] = Array.from({ length: 170 }, () => ({
      x: random(),
      // Most of them high up: the drifts cover the bottom of the sky.
      y: random() ** 1.3 * 0.86,
      depth: 0.3 + random() * 0.7,
      rays: random() < 0.06,
      light: makeGlimmer(random),
    }))
    const flakes: Flake[] = Array.from({ length: 110 }, () => {
      const depth = random() ** 1.6
      return { x: random(), y: random(), size: 0.9 + depth * 2.6, depth, phase: random() * Math.PI * 2, sway: 8 + random() * 22 }
    })
    const meteors: Meteor[] = []
    const crystals = [crystal(0), crystal(1), crystal(2)]
    const soft = grain()
    const sunGlow = paintSunGlow()
    const rays = [paintRay('96, 236, 208', '110, 190, 255'), paintRay('110, 200, 255', '88, 214, 230')]
    // The rays are drawn onto one small sheet, then blurred onto a second: blurring something this small costs next to nothing.
    const sheet = document.createElement('canvas')
    const aurora = document.createElement('canvas')
    sheet.width = aurora.width = AURORA_WIDTH
    sheet.height = aurora.height = AURORA_HEIGHT
    const a = sheet.getContext('2d')!
    const blurred = aurora.getContext('2d')!
    blurred.filter = 'blur(1.2px)'
    let night = paintNight(16, 16)
    let drifts = paintDrifts(16, 16, 1)
    // The sky above the far drift: the sun's disc is only drawn inside it, since the drifts are not quite solid.
    let openSky = new Path2D()

    let width = 0
    let height = 0
    let frame = 0
    let last = performance.now()
    let wasLit = live.current.bright
    // How strongly the aurora shows, and how far up the sun is: both ease toward where they should be.
    let veil = wasLit ? 1 : 0.4
    let risen = wasLit ? live.current.sun : 0
    let surge = 0 // 1 as the score lands, fading: the aurora flares and the wind gets up
    let nextMeteor = 4
    let showerLeft = 0
    let showerGap = 0

    const launch = () => {
      const leftward = Math.random() < 0.7
      const angle = Math.PI * (0.1 + Math.random() * 0.2)
      const speed = 620 + Math.random() * 620
      const span = 0.6 + Math.random() * 0.6
      meteors.push({
        x: width * (leftward ? 0.25 + Math.random() * 0.8 : Math.random() * 0.7),
        y: height * (-0.05 + Math.random() * 0.35),
        vx: Math.cos(angle) * speed * (leftward ? -1 : 1),
        vy: Math.sin(angle) * speed,
        life: span,
        span,
        tint: METEOR_TINTS[Math.floor(Math.random() * METEOR_TINTS.length)],
        width: 1.2 + Math.random() * 1.4,
      })
    }

    /** The aurora: two curtains of upright rays hung along slow waves, brighter where they fold. */
    const paintAurora = (seconds: number, strength: number) => {
      a.clearRect(0, 0, AURORA_WIDTH, AURORA_HEIGHT)
      a.globalCompositeOperation = 'lighter'
      const strip = AURORA_WIDTH / AURORA_STRIPS
      for (let curtain = 0; curtain < 2; curtain++) {
        const ray = rays[curtain]
        const pace = curtain === 0 ? 1 : -0.7
        for (let index = 0; index < AURORA_STRIPS; index++) {
          const x = index / AURORA_STRIPS
          const foot = AURORA_HEIGHT * (0.5 + curtain * 0.16 + 0.1 * Math.sin(x * 5.2 + seconds * 0.13 * pace + curtain * 2) + 0.05 * Math.sin(x * 12.7 - seconds * 0.21 * pace))
          const fold = Math.sin(x * 9.4 + seconds * 0.31 * pace + curtain) * Math.sin(x * 3.1 - seconds * 0.17 + curtain * 4)
          const shine = 0.3 + 0.7 * fold * fold
          // It thins out toward both sides of the sky.
          const reach = Math.sin(Math.PI * Math.min(Math.max(x * 1.1 - 0.05, 0), 1)) ** 0.7
          const tall = AURORA_HEIGHT * (0.3 + 0.32 * shine)
          a.globalAlpha = Math.min(shine * reach * strength * (curtain === 0 ? 0.62 : 0.46), 1)
          a.drawImage(ray, index * strip, foot - tall, strip, tall)
        }
      }
      blurred.clearRect(0, 0, AURORA_WIDTH, AURORA_HEIGHT)
      blurred.drawImage(sheet, 0, 0)
    }

    const draw = (now: number) => {
      if (!still) frame = requestAnimationFrame(draw)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const seconds = now / 1000
      const { bright: lit, sun: height01 } = live.current
      if (lit && !wasLit && !still) {
        surge = 1
        showerLeft = height01 > 0.75 ? 5 : 2
        showerGap = 0.3
      }
      wasLit = lit
      surge *= Math.exp(-dt * 0.9)
      const ease = still ? 1 : Math.min(dt * 1.6, 1)
      veil += ((lit ? 1 : 0.4) - veil) * ease
      risen += ((lit ? height01 : 0) - risen) * (still ? 1 : Math.min(dt * 1.1, 1))

      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.drawImage(night, 0, 0, width, height)

      paintAurora(still ? 40 : seconds, veil + surge * 0.8)
      c.globalCompositeOperation = 'screen'
      c.drawImage(aurora, -width * 0.04, -height * 0.05, width * 1.08, height * 0.74)

      c.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        if (!still) glimmer(star.light, seconds, star.depth > 0.55)
        const alpha = (still ? 0.7 : star.light.shine) * star.depth * (0.45 + 0.55 * veil)
        paintStar(c, star.x * width, star.y * height, star.depth * 1.25, alpha, star.depth > 0.85 ? '255,233,196' : '223,233,255', star.light.glint, star.rays)
      }

      // ---- shooting stars: one now and then, and a few as the score lands
      if (!still) {
        nextMeteor -= dt
        if (nextMeteor <= 0) {
          launch()
          nextMeteor = 4 + Math.random() * 6
        }
        if (showerLeft > 0) {
          showerGap -= dt
          if (showerGap <= 0) {
            launch()
            showerLeft--
            showerGap = 0.15 + Math.random() * 0.25
          }
        }
      }
      for (let index = meteors.length - 1; index >= 0; index--) {
        const meteor = meteors[index]
        meteor.x += meteor.vx * dt
        meteor.y += meteor.vy * dt
        meteor.life -= dt
        if (meteor.life <= 0) {
          meteors.splice(index, 1)
          continue
        }
        // Fades in quickly and out slowly, with a tail a fifth of a second long.
        const shine = Math.min((meteor.span - meteor.life) * 8, 1) * Math.min(meteor.life * 3, 1)
        const tailX = meteor.x - meteor.vx * 0.2
        const tailY = meteor.y - meteor.vy * 0.2
        const tail = c.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
        tail.addColorStop(0, `rgba(${meteor.tint}, ${shine})`)
        tail.addColorStop(1, `rgba(${meteor.tint}, 0)`)
        c.globalAlpha = 1
        c.strokeStyle = tail
        c.lineWidth = meteor.width
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(meteor.x, meteor.y)
        c.lineTo(tailX, tailY)
        c.stroke()
      }

      // ---- the low sun: its glow first, then the disc, and the drifts in front of both
      const sunX = width * SUN_AT
      const horizon = farCrest(SUN_AT) * height
      const span = Math.min(width, height)
      if (risen > 0.01) {
        const disc = span * 0.05
        // At its highest the disc stands a little over half clear of the drift.
        const sunY = horizon + disc * (1.1 - risen * 1.45)
        const halo = span * (0.42 + 0.5 * risen) * (1 + surge * 0.25)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = Math.min(0.25 + risen * 0.75, 1)
        c.drawImage(sunGlow, sunX - halo, sunY - halo * 0.8, halo * 2, halo * 1.6)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = Math.min(risen * 1.6, 1)
        const face = c.createLinearGradient(0, sunY - disc, 0, sunY + disc)
        face.addColorStop(0, '#fffbe6')
        face.addColorStop(1, '#ffd25e')
        c.fillStyle = face
        c.save()
        c.clip(openSky)
        c.beginPath()
        c.arc(sunX, sunY, disc, 0, Math.PI * 2)
        c.fill()
        c.restore()
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.drawImage(drifts, 0, 0, width, height)
      // The sun's light lies along the far crest.
      if (risen > 0.01) {
        const spill = span * (0.2 + 0.3 * risen)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.35 * risen
        c.drawImage(sunGlow, sunX - spill, horizon - spill * 0.16, spill * 2, spill * 0.42)
      }

      // ---- the snow, in front of everything
      c.globalCompositeOperation = 'source-over'
      const wind = 14 + Math.sin(seconds * 0.23) * 10 + surge * 260
      for (const flake of flakes) {
        const sway = still ? 0 : Math.sin(seconds * 0.6 + flake.phase) * flake.sway
        if (!still) {
          flake.y += ((16 + flake.depth * 44) * dt) / height
          flake.x = (flake.x + (wind * (0.3 + flake.depth) * dt) / width + 1) % 1
          if (flake.y > 1.03) {
            flake.y = -0.03
            flake.x = Math.random()
          }
        }
        const x = flake.x * width + sway
        const y = flake.y * height
        c.globalAlpha = 0.28 + flake.depth * 0.5
        if (flake.size > 2.1) {
          // A near flake is a crystal, turning slowly as it falls.
          const reach = flake.size * 3.1
          c.save()
          c.translate(x, y)
          c.rotate(flake.phase + (still ? 0 : seconds * ((flake.phase % 1) - 0.5) * 0.9))
          c.drawImage(crystals[Math.floor(flake.phase * 10) % 3], -reach, -reach, reach * 2, reach * 2)
          c.restore()
          continue
        }
        const reach = flake.size * 2.2
        c.drawImage(soft, x - reach, y - reach, reach * 2, reach * 2)
      }
      c.globalAlpha = 1
    }

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = element.clientWidth
      height = element.clientHeight
      element.width = width * ratio
      element.height = height * ratio
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      night = paintNight(Math.ceil(width / 2), Math.ceil(height / 2)) // soft, so half size is plenty
      drifts = paintDrifts(width, height, ratio)
      openSky = new Path2D()
      openSky.moveTo(0, 0)
      for (let x = 0; x <= width + 8; x += 8) openSky.lineTo(x, farCrest(x / width) * height)
      openSky.lineTo(width, 0)
      openSky.closePath()
      // With motion reduced nothing else would draw the new size.
      if (still) draw(performance.now())
    }
    resize()
    window.addEventListener('resize', resize)
    if (!still) frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvas} className="winter-sky" aria-hidden="true" />
}
