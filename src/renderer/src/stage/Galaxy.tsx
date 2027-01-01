import { useEffect, useRef } from 'react'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from '../starlight'

/** A small repeatable random-number source, so the sky looks the same every time. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

const NEBULA = ['rgba(62, 139, 230, 0.34)', 'rgba(40, 112, 255, 0.28)', 'rgba(255, 64, 150, 0.22)', 'rgba(32, 200, 224, 0.16)']

/** Space itself: a dark gradient with soft clouds of colour. Drawn once. */
function paintNebula(width: number, height: number, seed = 41, clear = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')!
  // `clear` leaves out the dark of space: only the clouds, to drift over the first layer.
  if (!clear) {
    const sky = c.createLinearGradient(0, 0, width, height)
    sky.addColorStop(0, '#03070b')
    sky.addColorStop(0.55, '#06111d')
    sky.addColorStop(1, '#03080d')
    c.fillStyle = sky
    c.fillRect(0, 0, width, height)
  }
  const random = seeded(seed)
  c.globalCompositeOperation = 'screen'
  for (let cloud = 0; cloud < (clear ? 6 : 9); cloud++) {
    const x = random() * width
    const y = random() * height
    const radius = (0.22 + random() * 0.3) * Math.max(width, height)
    const glow = c.createRadialGradient(x, y, 0, x, y, radius)
    glow.addColorStop(0, NEBULA[cloud % NEBULA.length])
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, width, height)
  }
  return canvas
}

/**
 * A spiral galaxy seen face-on, as a picture that can then be turned and
 * tilted. Stars are scattered along three arms that wind outward; the
 * further from the centre, the cooler and fainter they are.
 */
function paintSpiral(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  const centre = size / 2
  const reach = size * 0.46
  const random = seeded(7)
  const gauss = () => random() + random() + random() - 1.5 // roughly bell-shaped, centred on 0

  const core = c.createRadialGradient(centre, centre, 0, centre, centre, reach * 0.42)
  core.addColorStop(0, 'rgba(255, 244, 214, 0.95)')
  core.addColorStop(0.12, 'rgba(255, 214, 150, 0.5)')
  core.addColorStop(0.45, 'rgba(117, 177, 248, 0.16)')
  core.addColorStop(1, 'rgba(0, 0, 0, 0)')
  c.fillStyle = core
  c.fillRect(0, 0, size, size)

  for (let star = 0; star < 3400; star++) {
    const distance = Math.pow(random(), 0.62) * reach
    const arm = (star % 3) * ((Math.PI * 2) / 3)
    // The winding: the angle grows with the logarithm of the distance.
    const angle = arm + 3.4 * Math.log(1 + distance / (reach * 0.11)) + (gauss() * 0.55) / (1 + distance / (reach * 0.4))
    const x = centre + Math.cos(angle) * distance + gauss() * 5
    const y = centre + Math.sin(angle) * distance + gauss() * 5
    const far = distance / reach
    const hue = far < 0.25 ? 42 : far < 0.6 ? 210 + random() * 60 : 300 + random() * 40
    c.fillStyle = `hsla(${hue}, ${far < 0.25 ? 90 : 80}%, ${88 - far * 22}%, ${0.9 - far * 0.55})`
    const radius = 0.5 + random() * random() * 2.1
    c.beginPath()
    c.arc(x, y, radius, 0, Math.PI * 2)
    c.fill()
  }
  return canvas
}

interface Twinkle {
  x: number
  y: number
  depth: number
  /** One of the few bright enough to throw rays. */
  rays: boolean
  light: Glimmer
}

/** A bright mote going round the galaxy in its plane: faster the nearer the core, as real stars are. */
interface Orbiter {
  /** Distance from the core, as a share of the galaxy's radius. */
  radius: number
  angle: number
  size: number
  tint: string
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

/** How the galaxy lies on the screen: turned a little, and tipped away from us. */
const TILT = -0.42
const FLATTEN = 0.5
const METEOR_TINTS = ['255,255,255', '255,226,170', '170,205,255', '255,170,215']

/**
 * The night sky behind the score: clouds of colour that drift, a slowly turning
 * spiral galaxy with a breathing core and stars going round it, twinkling stars
 * at three depths, and shooting stars.
 * `bright` raises the lights when the score lands: the galaxy spins up, a ring
 * of light spreads out from its core, and a shower of shooting stars crosses.
 */
export function Galaxy({ bright }: { bright: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const lit = useRef(bright)
  lit.current = bright

  useEffect(() => {
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const random = seeded(99)
    const stars: Twinkle[] = Array.from({ length: 280 }, () => ({
      x: random(),
      y: random(),
      depth: 0.3 + random() * 0.7,
      rays: random() < 0.06,
      light: makeGlimmer(random),
    }))
    const orbiters: Orbiter[] = Array.from({ length: 90 }, () => {
      const radius = 0.1 + Math.pow(random(), 0.8) * 0.8
      return {
        radius,
        angle: random() * Math.PI * 2,
        size: 0.7 + random() * 1.5,
        tint: radius < 0.3 ? '255,226,170' : random() < 0.5 ? '190,205,255' : '230,180,255',
      }
    })
    const meteors: Meteor[] = []
    let drift = paintNebula(16, 16, 77, true)
    const spiral = paintSpiral(1000)
    let nebula = paintNebula(16, 16)
    let width = 0
    let height = 0
    let frame = 0
    let last = performance.now()
    let turn = 0
    let glow = lit.current ? 1 : 0.4
    let wasLit = lit.current
    let warp = 0 // 1 at the moment the score lands, fading out: the stars streak past
    let ring = 1 // the ring of light from the core: 0 as the score lands, 1 once it has gone
    let nextMeteor = 1.5
    let showerLeft = 0
    let showerGap = 0

    const launch = () => {
      const leftward = Math.random() < 0.7
      const angle = Math.PI * (0.1 + Math.random() * 0.22)
      const speed = 620 + Math.random() * 620
      const span = 0.6 + Math.random() * 0.6
      meteors.push({
        x: width * (leftward ? 0.25 + Math.random() * 0.8 : Math.random() * 0.7),
        y: height * (-0.05 + Math.random() * 0.45),
        vx: Math.cos(angle) * speed * (leftward ? -1 : 1),
        vy: Math.sin(angle) * speed,
        life: span,
        span,
        tint: METEOR_TINTS[Math.floor(Math.random() * METEOR_TINTS.length)],
        width: 1.2 + Math.random() * 1.6,
      })
    }

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = element.clientWidth
      height = element.clientHeight
      element.width = width * ratio
      element.height = height * ratio
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      nebula = paintNebula(Math.ceil(width / 2), Math.ceil(height / 2)) // soft, so half size is plenty
      drift = paintNebula(Math.ceil(width / 3), Math.ceil(height / 3), 77, true)
    }
    resize()
    window.addEventListener('resize', resize)

    const draw = (now: number) => {
      if (!still) frame = requestAnimationFrame(draw)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const seconds = now / 1000
      glow += ((lit.current ? 1 : 0.4) - glow) * Math.min(dt * 2.5, 1)
      if (lit.current && !wasLit && !still) {
        warp = 1
        ring = 0
        showerLeft = 7
        showerGap = 0.25
      }
      wasLit = lit.current
      warp *= Math.exp(-dt * 1.8)

      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.drawImage(nebula, 0, 0, width, height)
      // A second layer of cloud wanders slowly across the first, so the colours never sit still.
      c.globalCompositeOperation = 'screen'
      c.globalAlpha = 0.5 + 0.2 * Math.sin(seconds * 0.23)
      c.drawImage(drift, -width * 0.12 + Math.sin(seconds * 0.031) * width * 0.06, -height * 0.12 + Math.cos(seconds * 0.027) * height * 0.06, width * 1.24, height * 1.24)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'

      // The galaxy: tilted away from us and turning very slowly.
      turn += dt * (0.035 + warp * 0.9)
      const span = Math.max(width, height) * 1.05
      c.save()
      c.translate(width * 0.64, height * 0.47)
      c.rotate(TILT)
      c.scale(1, FLATTEN)
      c.rotate(turn)
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.5 + 0.5 * glow
      c.drawImage(spiral, -span / 2, -span / 2, span, span)
      c.restore()

      // ---- in the galaxy's own plane: the core, the stars going round it, the ring of light
      const reach = span * 0.46
      c.save()
      c.translate(width * 0.64, height * 0.47)
      c.rotate(TILT)
      c.scale(1, FLATTEN)
      c.globalCompositeOperation = 'lighter'

      // The core breathes.
      const breath = still ? 1 : 1 + 0.1 * Math.sin(seconds * 1.1)
      const heart = c.createRadialGradient(0, 0, 0, 0, 0, reach * 0.3 * breath)
      heart.addColorStop(0, `rgba(255, 240, 205, ${0.34 * glow})`)
      heart.addColorStop(0.35, `rgba(255, 190, 120, ${0.16 * glow})`)
      heart.addColorStop(1, 'rgba(255, 190, 120, 0)')
      c.globalAlpha = 1
      c.fillStyle = heart
      c.beginPath()
      c.arc(0, 0, reach * 0.3 * breath, 0, Math.PI * 2)
      c.fill()

      for (const orbiter of orbiters) {
        // Nearer the core means a quicker lap; the whole lot hurries while the stars are streaking.
        if (!still) orbiter.angle += (dt * (0.05 + warp * 1.1)) / Math.pow(orbiter.radius, 1.5)
        const distance = orbiter.radius * reach
        // Each one drags a short arc of light behind it.
        c.strokeStyle = `rgba(${orbiter.tint}, ${0.3 * glow})`
        c.lineWidth = orbiter.size
        c.beginPath()
        c.arc(0, 0, distance, orbiter.angle - (0.05 + warp * 0.5) / Math.sqrt(orbiter.radius), orbiter.angle)
        c.stroke()
        c.fillStyle = `rgba(${orbiter.tint}, ${0.95 * glow})`
        c.beginPath()
        c.arc(Math.cos(orbiter.angle) * distance, Math.sin(orbiter.angle) * distance, orbiter.size, 0, Math.PI * 2)
        c.fill()
      }

      // The moment the score lands, a ring of light leaves the core and crosses the disc.
      if (ring < 1) {
        ring = Math.min(ring + dt / 1.7, 1)
        const eased = 1 - (1 - ring) ** 3
        c.strokeStyle = `rgba(255, 232, 180, ${(1 - ring) * 0.8})`
        c.lineWidth = 2 + (1 - ring) * 10
        c.beginPath()
        c.arc(0, 0, reach * (0.05 + eased * 1.25), 0, Math.PI * 2)
        c.stroke()
      }
      c.restore()

      c.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        const slip = star.depth * dt * (0.004 + warp * 0.55)
        if (!still) star.x = (star.x - slip + 1) % 1 // nearer stars drift faster
        if (!still) glimmer(star.light, seconds, star.depth > 0.55)
        const alpha = (still ? 0.7 : star.light.shine) * star.depth * (0.5 + 0.5 * glow)
        const tint = star.depth > 0.85 ? '255,233,196' : '223,230,255'
        const x = star.x * width
        const y = star.y * height
        if (warp > 0.2) {
          // Stretched into streaks while the galaxy spins up.
          const size = star.depth * 1.7
          c.globalAlpha = alpha
          c.fillStyle = `rgb(${tint})`
          c.fillRect(x, y, size + warp * star.depth * 90, size)
        } else paintStar(c, x, y, star.depth * 1.25, alpha, tint, star.light.glint, star.rays)
      }

      // ---- shooting stars: one every few seconds, and a shower as the score lands
      if (!still) {
        nextMeteor -= dt
        if (nextMeteor <= 0) {
          launch()
          nextMeteor = 1.6 + Math.random() * 3.4
        }
        if (showerLeft > 0) {
          showerGap -= dt
          if (showerGap <= 0) {
            launch()
            showerLeft--
            showerGap = 0.12 + Math.random() * 0.2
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
        c.fillStyle = `rgba(255, 255, 255, ${shine})`
        c.beginPath()
        c.arc(meteor.x, meteor.y, meteor.width * 0.9, 0, Math.PI * 2)
        c.fill()
      }
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvas} className="galaxy" aria-hidden="true" />
}
