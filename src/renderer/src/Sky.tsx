import type { Effects } from '@shared/efficiency'
import { useEffect, useRef } from 'react'
import { CONSTELLATIONS } from './constellations'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from './starlight'

interface Star {
  x: number
  y: number
  size: number
  depth: number
  /** The star's colour: most are blue-white, some gold, a few rose or ice blue. */
  tint: string
  /** 1 for a full star; the galaxy's fine dust is fainter. */
  dim: number
  /** The brightest few get four fine rays, like a star seen through a lens. */
  rays: boolean
  /** Its flicker, and whether it is big enough to flash now and then. */
  light: Glimmer
  flashes: boolean
}

/** One flake of the snowfall. Near flakes are bigger, faster and softer-edged. */
interface Flake {
  x: number
  y: number
  size: number
  depth: number
  /** Its own slow side-to-side drift: where in the swing it is, and how wide. */
  phase: number
  sway: number
}

interface Ripple {
  x: number
  y: number
  age: number
}

interface Meteor {
  x: number
  y: number
  vx: number
  vy: number
  /** Seconds left, and how long it had to begin with. */
  life: number
  span: number
  width: number
  /** How much of its path stays lit behind it, in seconds of travel. */
  tail: number
  tint: string
  /** A fireball: slower, brighter, shedding sparks, ending in a flash. */
  fire: boolean
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
}

/** A constellation laid out in window pixels, and how brightly it is showing (0-1). */
interface Figure {
  points: { x: number; y: number; size: number; warm: boolean }[]
  centre: { x: number; y: number }
  reach: number
  glow: number
  /** How much of its outline has been traced so far, 0-1. */
  drawn: number
  /** Whether its name would land on open sky rather than under a song or a button. */
  nameFits: boolean
  nameChecked: number
}

/** The lying snow is kept as a depth every this many pixels across. */
const PILE_STEP = 6
/** A gust comes once the snow lies this deep on average, or this deep anywhere, in pixels. */
const PILE_FULL = 36
const PILE_PEAK = 88
/** How long a gust blows, in seconds. */
const GUST = 4.5

/** This often, a gust gathers the snow it lifts into a snowman instead of carrying it off. */
const SNOWMAN_CHANCE = 0.6

/** Eases in and out: 0 at 0, 1 at 1, level at both ends. */
const smooth = (value: number) => {
  const t = Math.min(Math.max(value, 0), 1)
  return t * t * (3 - 2 * t)
}
/** Arrives with a small overshoot and settles: for things that pop into place. */
const settle = (value: number) => {
  const t = Math.min(Math.max(value, 0), 1) - 1
  return 1 + 2.7 * t ** 3 + 1.7 * t ** 2
}

/** One soft-edged grain of snow, drawn once and stamped for every grain in the air. */
export function grain(): HTMLCanvasElement {
  const sheet = document.createElement('canvas')
  sheet.width = sheet.height = 32
  const c = sheet.getContext('2d')!
  const soft = c.createRadialGradient(16, 16, 0, 16, 16, 16)
  soft.addColorStop(0, 'rgba(255,255,255,1)')
  soft.addColorStop(0.28, 'rgba(240,248,255,0.85)')
  soft.addColorStop(0.6, 'rgba(205,230,255,0.22)')
  soft.addColorStop(1, 'rgba(205,230,255,0)')
  c.fillStyle = soft
  c.fillRect(0, 0, 32, 32)
  return sheet
}

/**
 * A snow crystal drawn once, to be stamped wherever a near flake falls.
 * Each kind has six arms alike, as real ones do, and differs in its branches.
 */
export function crystal(kind: number): HTMLCanvasElement {
  const size = 96
  const sheet = document.createElement('canvas')
  sheet.width = sheet.height = size
  const c = sheet.getContext('2d')!
  c.translate(size / 2, size / 2)
  c.strokeStyle = '#f4faff'
  c.lineCap = 'round'
  c.shadowColor = 'rgba(170,215,255,0.9)'
  c.shadowBlur = 5
  const reach = size * 0.42
  // Where along the arm each pair of branches sits, and how long they are.
  const branches = [
    [
      [0.45, 0.3],
      [0.72, 0.2],
    ],
    [
      [0.34, 0.2],
      [0.58, 0.34],
      [0.82, 0.14],
    ],
    [[0.62, 0.36]],
  ][kind % 3]
  for (let arm = 0; arm < 6; arm++) {
    c.save()
    c.rotate((arm * Math.PI) / 3)
    c.lineWidth = 3.2
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(0, -reach)
    c.stroke()
    c.lineWidth = 2.4
    for (const [at, length] of branches) {
      for (const side of [-1, 1]) {
        c.beginPath()
        c.moveTo(0, -reach * at)
        c.lineTo(side * reach * length * 0.82, -reach * (at + length * 0.58))
        c.stroke()
      }
    }
    if (kind % 3 === 2) {
      // A small plate at the heart of this one.
      c.beginPath()
      c.moveTo(0, -reach * 0.22)
      c.lineTo(reach * 0.19, -reach * 0.11)
      c.stroke()
    }
    c.restore()
  }
  c.fillStyle = '#ffffff'
  c.beginPath()
  c.arc(0, 0, 3, 0, Math.PI * 2)
  c.fill()
  return sheet
}

/** Stars within this many pixels of the pointer light up. */
const REACH = 150
/** The pointer leaves a mote of stardust behind for every this many pixels it travels. */
const DUST_EVERY = 16
/** How long a mote of stardust lasts, in seconds. */
const DUST_LIFE = 0.9
/** How far the nearest stars slide when the pointer crosses the whole window. */
const PARALLAX = 46
/** Constellations are far away: they slide this share of the full distance. */
const FIGURE_DEPTH = 0.3
/** Every so often the sky points one constellation out: this long on, then on to the next. */
const TOUR_SHOW = 9
const TOUR_REST = 5

const TINTS = ['227,233,255', '227,233,255', '227,233,255', '255,231,184', '255,231,184', '255,205,214', '190,222,255']
const METEOR_TINTS = ['255,255,255', '255,255,255', '255,236,190', '190,225,255', '200,255,232']

/**
 * The night sky behind the menus, on the longest night of the year, and it
 * notices you.
 *
 *  - Snow falls the whole time, near flakes large and soft, far ones fine. It
 *    leans with a slow wind, and with the pointer. Two drifts lie along the
 *    bottom of the window, and the falling snow piles up on them where it
 *    lands, until a gust comes through and blows the pile away. More often
 *    than not the gust gathers that snow into a snowman, ball by ball; he is
 *    dressed, waves, and goes with the next gust.
 *    The nearest flakes are six-armed crystals that turn as they fall.
 *
 *  - Six constellations are always there, their outlines faint. Every few
 *    seconds the sky traces one of them star to star and names it; pointing at
 *    one does the same.
 *  - Shooting stars cross every few seconds, each a different speed, length
 *    and colour. Now and then a whole shower falls from one corner, and once
 *    in a while a slow fireball sheds sparks and goes out with a flash.
 *  - Moving the pointer slides the stars the other way, near ones further than
 *    far ones, so the sky has depth; stars close to the pointer brighten, and
 *    a little stardust trails behind it.
 *  - Clicking sends a ring outward that makes each star flare as it passes,
 *    and launches a shooting star from that spot.
 *
 * It stops drawing while the singing screen covers it.
 *
 * In efficiency mode (`look`) it is the same sky with most of that left out:
 * some of the same stars in the same places, a little snow, the constellations
 * as faint outlines, drawn a few times a second.
 */
/**
 * @param plain leave out the sky's own constellations: the galaxy page draws
 *              constellations of songs over it, and two sets would be a muddle
 * @param japanese name the constellations in Japanese. Whoever shows the sky
 *              says so (the window and the phone remote each keep their own
 *              language), which also keeps this file free of either's words.
 * @param look  how much to draw (see `effectsFor`); left out, everything
 */
export function Sky({ plain = false, japanese = false, look }: { plain?: boolean; japanese?: boolean; look?: Effects['sky'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const plainNow = useRef(plain)
  plainNow.current = plain
  const japaneseNow = useRef(japanese)
  japaneseNow.current = japanese

  useEffect(() => {
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const want = { stars: look?.stars ?? 280, dust: look?.dust ?? 560, flakes: look?.flakes ?? 150, crystals: look?.crystals ?? true, piling: look?.piling ?? true, shootingStars: look?.shootingStars ?? true, pointer: look?.pointer ?? true, tour: look?.tour ?? true, fps: look?.fps ?? 0, pixelRatio: look?.pixelRatio ?? 2 }
    let seed = 20261224
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const stars: Star[] = Array.from({ length: 280 }, () => {
      const size = 0.5 + random() * random() * 1.9
      return {
        x: random(),
        y: random(),
        size,
        depth: 0.15 + random() * 0.85,
        tint: TINTS[Math.floor(random() * TINTS.length)],
        dim: 1,
        rays: size > 1.75,
        light: makeGlimmer(random),
        flashes: size > 0.95,
      }
    })
    // A band of faint, fine stars running corner to corner: the galaxy seen edge-on.
    // Random numbers added together bunch toward the middle, which gives the band its soft edges.
    const band: Star[] = []
    for (let index = 0; index < 560; index++) {
      const along = random()
      const across = (random() + random() + random() - 1.5) * 0.16
      band.push({
        x: along + across * 0.45,
        y: 0.92 - along * 0.84 + across,
        size: 0.4 + random() * 0.8,
        depth: 0.08 + random() * 0.2,
        tint: random() > 0.6 ? '255,231,184' : '227,233,255',
        dim: 0.4 + random() * 0.4,
        rays: false,
        light: makeGlimmer(random),
        flashes: false,
      })
    }
    // Every sky is made the same way and then thinned, so a lighter sky is some of the same stars, each where it always is.
    stars.length = Math.min(stars.length, want.stars)
    stars.push(...band.slice(0, want.dust))

    const flakes: Flake[] = Array.from({ length: 150 }, () => {
      const depth = random() ** 1.6
      return { x: random(), y: random(), size: 0.9 + depth * 2.6, depth, phase: random() * Math.PI * 2, sway: 8 + random() * 22 }
    })
    flakes.length = Math.min(flakes.length, want.flakes)
    // The wind: a slow breath of its own, leaning with the pointer.
    let wind = 0
    // Snow that has landed: how deep it lies over each few pixels of the window's bottom edge.
    let pile = new Float32Array(0)
    // A gust in progress: which way it blows (-1 left, 1 right) and for how long it has.
    let gust = { dir: 0, age: 0 }
    let calm = 0
    const crystals = want.crystals ? [crystal(0), crystal(1), crystal(2)] : []
    const soft = grain()
    // Sometimes a gust builds a snowman out of the snow it lifts.
    //  `grow`   0-1: how much of his body has gathered (bottom ball first, head last)
    //  `dress`  seconds since the body was whole: arms, scarf, face and hat arrive in turn
    //  `leaving`/`gone`: the next gust is taking him, and how far along that is
    let snowman: { x: number; grow: number; dress: number; leaving: boolean; gone: number } | null = null
    // Snow torn off the pile by a gust. A grain with `to` is on its way into the snowman; the rest leave the window.
    const spray: { x: number; y: number; vx: number; vy: number; life: number; size: number; age: number; to?: { x: number; y: number } }[] = []

    let width = 0
    let height = 0
    let figures: Figure[] = []
    const layOut = () => {
      const span = Math.min(width, height)
      figures = CONSTELLATIONS.map((shape, index) => {
        const angle = (shape.turn * Math.PI) / 180
        const size = shape.size * span
        const centre = { x: shape.at[0] * width, y: shape.at[1] * height }
        const points = shape.stars.map(([x, y, rank, warm]) => {
          const dx = (x - 0.5) * size
          const dy = (y - 0.5) * size
          return { x: centre.x + dx * Math.cos(angle) - dy * Math.sin(angle), y: centre.y + dx * Math.sin(angle) + dy * Math.cos(angle), size: 2.5 - rank * 0.55, warm: Boolean(warm) }
        })
        return { points, centre, reach: size * 0.62, glow: figures[index]?.glow ?? 0, drawn: figures[index]?.drawn ?? 0, nameFits: false, nameChecked: 0 }
      })
    }

    /** True where nothing but the page's background is in front of the sky. */
    const isOpenSky = (x: number, y: number) => {
      const top = document.elementFromPoint(x, y)
      return top != null && top.matches('.app, .main, .view, .library, .library > section, .songs, .shelf, .shelf ul, .empty')
    }

    const pointer = { x: -9999, y: -9999, inside: false }
    // Where the sky has slid to; it eases toward the pointer instead of jumping.
    const slide = { x: 0, y: 0 }
    const ripples: Ripple[] = []
    const meteors: Meteor[] = []
    const sparks: Spark[] = []
    const flashes: { x: number; y: number; age: number }[] = []
    let nextMeteor = 2.5
    let nextShower = 24
    // A shower in progress: how many are still to fall, from where, and which way.
    let shower = { left: 0, gap: 0, angle: 0, fromRight: true }
    let touring = -CONSTELLATIONS.length
    let tourClock = 2

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, want.pixelRatio)
      width = element.clientWidth
      height = element.clientHeight
      element.width = width * ratio
      element.height = height * ratio
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      pile = new Float32Array(Math.ceil(width / PILE_STEP) + 1)
      layOut()
      // Drawn only now and then (or, held still, never again): show the new size straight away.
      if (want.fps > 0) paint(performance.now())
    }
    // Stardust left behind the pointer: a few motes that drift and go out.
    const dust: { x: number; y: number; vx: number; vy: number; age: number; size: number; warm: boolean }[] = []
    let travelled = 0
    const onMove = (event: PointerEvent) => {
      if (pointer.inside && !still) {
        travelled += Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y)
        while (travelled > DUST_EVERY && dust.length < 60) {
          travelled -= DUST_EVERY
          dust.push({
            x: event.clientX + (Math.random() - 0.5) * 14,
            y: event.clientY + (Math.random() - 0.5) * 14,
            vx: (Math.random() - 0.5) * 16,
            vy: 6 + Math.random() * 14,
            age: 0,
            size: 0.6 + Math.random() * 1.1,
            warm: Math.random() < 0.4,
          })
        }
        travelled = Math.min(travelled, DUST_EVERY)
      }
      pointer.x = event.clientX
      pointer.y = event.clientY
      pointer.inside = true
    }
    const onLeave = () => (pointer.inside = false)
    // A finger that lifts has left, though no "leave" is reported for it as there is for a mouse.
    const onLift = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') pointer.inside = false
    }

    /** Send a shooting star on its way. `angle` is how steeply it falls, in radians below level. */
    const launch = (x: number, y: number, angle: number, leftward: boolean, fire = false) => {
      const speed = fire ? 300 + Math.random() * 120 : 520 + Math.random() * 640
      const span = fire ? 1.9 + Math.random() * 0.6 : 0.55 + Math.random() * 0.6
      meteors.push({
        x,
        y,
        vx: Math.cos(angle) * speed * (leftward ? -1 : 1),
        vy: Math.sin(angle) * speed,
        life: span,
        span,
        width: fire ? 3 : 1 + Math.random() * 1.5,
        tail: fire ? 0.5 : 0.14 + Math.random() * 0.2,
        tint: fire ? '255,226,170' : METEOR_TINTS[Math.floor(Math.random() * METEOR_TINTS.length)],
        fire,
      })
    }
    const onDown = (event: PointerEvent) => {
      if (still) return
      ripples.push({ x: event.clientX, y: event.clientY, age: 0 })
      launch(event.clientX, event.clientY, Math.PI * (0.15 + Math.random() * 0.2), true)
    }

    let frame = 0
    let last = performance.now()
    // The longest step the sky takes in one go: a frame drawn late must not make the snow jump.
    const longest = want.fps > 0 ? 1.5 / want.fps : 0.05
    // The coloured clouds lean with the pointer. Written only when they have moved, since every write has the whole page's styles looked at again.
    let leaned = ''
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      paint(now)
    }
    const paint = (now: number) => {
      if (document.querySelector('.stage')) return
      const dt = Math.min((now - last) / 1000, longest)
      last = now
      const seconds = now / 1000
      c.clearRect(0, 0, width, height)

      const targetX = pointer.inside ? (pointer.x / width - 0.5) * -PARALLAX : 0
      const targetY = pointer.inside ? (pointer.y / height - 0.5) * -PARALLAX : 0
      slide.x += (targetX - slide.x) * Math.min(dt * 4, 1)
      slide.y += (targetY - slide.y) * Math.min(dt * 4, 1)
      // The coloured clouds lean the same way, a little less (see `.app` in styles.css).
      const lean = `${(slide.x * 0.6).toFixed(1)}px ${(slide.y * 0.6).toFixed(1)}px`
      if (lean !== leaned) {
        leaned = lean
        element.parentElement?.style.setProperty('--sky-x', `${(slide.x * 0.6).toFixed(1)}px`)
        element.parentElement?.style.setProperty('--sky-y', `${(slide.y * 0.6).toFixed(1)}px`)
      }

      for (const ripple of ripples) ripple.age += dt
      while (ripples.length && ripples[0].age > 2.2) ripples.shift()

      /** How much a passing ripple lights a point up, 0-1. */
      const flareAt = (x: number, y: number) => {
        let flare = 0
        for (const ripple of ripples) {
          // The ring is 40 px thick and travels at 520 px a second.
          const offset = Math.abs(Math.hypot(x - ripple.x, y - ripple.y) - ripple.age * 520)
          if (offset < 40) flare = Math.max(flare, (1 - offset / 40) * Math.max(1 - ripple.age / 2.2, 0))
        }
        return flare
      }
      /** A soft halo, and for the brightest stars four fine rays. */
      const shineOn = (x: number, y: number, radius: number, tint: string, alpha: number, rays: boolean) => {
        const glow = c.createRadialGradient(x, y, 0, x, y, radius * 5)
        glow.addColorStop(0, `rgba(${tint},${0.45 * alpha})`)
        glow.addColorStop(1, `rgba(${tint},0)`)
        c.globalAlpha = 1
        c.fillStyle = glow
        c.beginPath()
        c.arc(x, y, radius * 5, 0, Math.PI * 2)
        c.fill()
        if (!rays) return
        // Each ray is brightest at the star and thins to nothing.
        const reach = radius * (4 + 3 * alpha)
        for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
          const ray = c.createLinearGradient(x - dx * reach, y - dy * reach, x + dx * reach, y + dy * reach)
          ray.addColorStop(0, `rgba(${tint},0)`)
          ray.addColorStop(0.5, `rgba(${tint},${0.55 * alpha})`)
          ray.addColorStop(1, `rgba(${tint},0)`)
          c.strokeStyle = ray
          c.lineWidth = 0.9
          c.beginPath()
          c.moveTo(x - dx * reach, y - dy * reach)
          c.lineTo(x + dx * reach, y + dy * reach)
          c.stroke()
        }
      }

      // ---- the field of stars
      for (const star of stars) {
        const x = star.x * width + slide.x * star.depth
        const y = star.y * height + slide.y * star.depth
        if (!still) glimmer(star.light, seconds, star.flashes)
        let shine = (still ? 0.7 : star.light.shine) * star.dim
        let grow = 1

        const distance = Math.hypot(x - pointer.x, y - pointer.y)
        if (pointer.inside && distance < REACH) {
          // Eased, so the light falls away softly at the edge instead of at a line.
          const closeness = (1 - distance / REACH) ** 2
          shine = Math.min(1, shine + closeness)
          grow += closeness * 1.1
        }
        const flare = flareAt(x, y)
        shine = Math.min(1, shine + flare)
        grow += flare * 2

        paintStar(c, x, y, star.size * grow, shine, star.tint, still ? 0 : star.light.glint, star.rays)
      }

      // ---- the constellations
      // The tour moves on by itself; pointing at one always shows it.
      if (!still && want.tour) {
        tourClock -= dt
        if (tourClock <= 0) {
          touring = touring >= 0 ? -1 - touring : (-touring % figures.length)
          tourClock = touring >= 0 ? TOUR_SHOW : TOUR_REST
        }
      }
      const japanese = japaneseNow.current
      figures.forEach((figure, index) => {
        if (plainNow.current) return
        const ox = slide.x * FIGURE_DEPTH
        const oy = slide.y * FIGURE_DEPTH
        const pointed = pointer.inside && Math.hypot(figure.centre.x + ox - pointer.x, figure.centre.y + oy - pointer.y) < figure.reach
        const showing = pointed || (!still && touring === index)
        figure.glow += ((showing ? 1 : 0) - figure.glow) * Math.min(dt * (showing ? 2.2 : 1.1), 1)
        // The outline is traced while it brightens, and stays whole as it fades.
        figure.drawn = showing ? Math.min(figure.drawn + dt / 2.4, 1) : figure.glow < 0.03 ? 0 : figure.drawn
        const lines = CONSTELLATIONS[index].lines

        const stroke = (alpha: number, upTo: number) => {
          c.globalAlpha = alpha
          c.strokeStyle = '#d1e8fd'
          c.lineWidth = 1
          c.beginPath()
          lines.forEach(([from, to], step) => {
            const share = Math.min(Math.max(upTo * lines.length - step, 0), 1)
            if (share <= 0) return
            const a = figure.points[from]
            const b = figure.points[to]
            c.moveTo(a.x + ox, a.y + oy)
            c.lineTo(a.x + ox + (b.x - a.x) * share, a.y + oy + (b.y - a.y) * share)
          })
          c.stroke()
        }
        stroke(0.13, 1) // always there, barely
        if (figure.glow > 0.01) stroke(figure.glow * 0.62, still ? 1 : figure.drawn)

        for (const point of figure.points) {
          const x = point.x + ox
          const y = point.y + oy
          const twinkle = still ? 0.85 : 0.75 + 0.25 * Math.sin(seconds * 1.3 + point.x)
          const flare = flareAt(x, y)
          const radius = point.size * (1 + figure.glow * 0.5 + flare * 1.5)
          const tint = point.warm ? '255,214,170' : '236,240,255'
          c.globalAlpha = Math.min(1, twinkle + figure.glow * 0.25 + flare)
          c.fillStyle = `rgb(${tint})`
          c.beginPath()
          c.arc(x, y, radius, 0, Math.PI * 2)
          c.fill()
          shineOn(x, y, radius, tint, Math.min(1, 0.55 + figure.glow * 0.45 + flare), point.size > 1.6)
        }

        if (figure.glow > 0.05) {
          const lowest = Math.max(...figure.points.map((point) => point.y))
          // A name half-hidden behind a row of the list reads as a glitch, so it
          // is only written where the sky is open. Looked up a few times a second.
          if (now - figure.nameChecked > 300) {
            figure.nameChecked = now
            figure.nameFits = [-16, 0, 12].every((dy) => isOpenSky(figure.centre.x + ox, lowest + oy + 20 + dy))
          }
          if (!figure.nameFits) return
          c.globalAlpha = figure.glow * 0.8
          c.fillStyle = '#dbedfd'
          c.font = `600 ${japanese ? 12 : 11.5}px 'SF Pro Rounded', ui-rounded, 'Hiragino Maru Gothic ProN', system-ui, sans-serif`
          c.textAlign = 'center'
          c.letterSpacing = japanese ? '0.12em' : '0.16em'
          const name = CONSTELLATIONS[index].name
          c.fillText(japanese ? name.ja : name.en.toUpperCase(), figure.centre.x + ox, lowest + oy + 24)
          c.letterSpacing = '0px'
        }
      })

      // ---- snow lying along the bottom: two drifts, the far one dimmer
      const drift = (base: number, rise: number, wave: number, shift: number, alpha: number) => {
        const top = height - base
        const lying = c.createLinearGradient(0, top - rise, 0, height)
        lying.addColorStop(0, `rgba(214,234,252,${alpha})`)
        lying.addColorStop(1, `rgba(150,196,238,${alpha * 0.25})`)
        c.globalAlpha = 1
        c.fillStyle = lying
        c.beginPath()
        c.moveTo(0, height)
        for (let x = 0; x <= width + 24; x += 24) c.lineTo(x, top - rise * (0.5 + 0.5 * Math.sin((x + shift) / wave)) - rise * 0.3 * Math.sin((x + shift) / (wave * 0.37)))
        c.lineTo(width, height)
        c.fill()
      }
      drift(34, 46, 310, 120 - slide.x * 0.25, 0.14)
      drift(8, 34, 220, 900 - slide.x * 0.5, 0.24)

      // ---- the wind, and now and then a gust
      // Once enough snow has settled, a gust comes through and carries it off.
      if (!still && want.piling && gust.dir === 0) {
        calm += dt
        let total = 0
        let peak = 0
        for (const depth of pile) {
          total += depth
          if (depth > peak) peak = depth
        }
        if (calm > 8 && (total / Math.max(pile.length, 1) > PILE_FULL || peak > PILE_PEAK)) {
          gust = { dir: Math.random() < 0.5 ? -1 : 1, age: 0 }
          // A snowman already standing goes with this gust; otherwise it may build one, somewhere in the open middle.
          if (snowman) snowman.leaving = true
          else if (Math.random() < SNOWMAN_CHANCE) snowman = { x: width * (0.24 + Math.random() * 0.46), grow: 0, dress: 0, leaving: false, gone: 0 }
        }
      }
      const blowing = gust.dir !== 0
      if (blowing) {
        gust.age += dt
        if (gust.age > GUST) {
          gust = { dir: 0, age: 0 }
          calm = 0
        }
      }
      // It rises fast and dies away slowly.
      const force = blowing ? Math.min(gust.age / 0.5, 1) * Math.min((GUST - gust.age) / 1.5, 1) : 0
      const steady = (pointer.inside ? (pointer.x / width - 0.5) * 46 : 0) + Math.sin(seconds * 0.17) * 14
      wind += (steady + gust.dir * force * 620 - wind) * Math.min(dt * (blowing ? 3 : 0.8), 1)

      // ---- snow lying where it fell
      if (blowing) {
        // The gust strips the pile from the windward side across, throwing the snow up and along.
        const front = Math.min(gust.age / (GUST * 0.7), 1) * pile.length
        for (let column = 0; column < pile.length; column++) {
          const reached = gust.dir > 0 ? column < front : pile.length - column < front
          if (!reached || pile[column] < 0.05) continue
          const lost = pile[column] * Math.min(dt * 3.2, 1)
          pile[column] -= lost
          if (spray.length < 420 && Math.random() < lost * 0.9) {
            const building = snowman && !snowman.leaving && snowman.grow < 1
            spray.push({
              x: column * PILE_STEP,
              y: height - 6 - pile[column],
              vx: gust.dir * (260 + Math.random() * 420),
              vy: -(30 + Math.random() * 150),
              life: building ? 3 : 0.7 + Math.random() * 0.9,
              size: 0.8 + Math.random() * 1.6,
              age: 0,
              // Bound for whichever part of him is gathering now.
              to: building ? { x: snowman!.x + (Math.random() - 0.5) * 26, y: height - 14 - snowman!.grow * 96 - Math.random() * 18 } : undefined,
            })
          }
        }
      } else if (!still) {
        // Loose snow slumps: each heap slowly levels out into its neighbours.
        for (let column = 1; column < pile.length - 1; column++) pile[column] += (pile[column - 1] + pile[column + 1] - 2 * pile[column]) * Math.min(dt * 1.5, 0.4)
      }
      // ---- the snowman (drawn before the bank, so the bank covers his feet)
      if (snowman) {
        const man = snowman
        if (man.leaving) man.gone += dt / 1.1
        else if (man.grow < 1) man.grow = blowing ? Math.max(man.grow, smooth((gust.age - 0.5) / (GUST - 1.1))) : 1
        else man.dress += dt
        if (man.gone >= 1) {
          snowman = null
        } else {
          if (man.leaving && spray.length < 420 && Math.random() < 0.8) {
            spray.push({ x: man.x + (Math.random() - 0.5) * 40, y: height - 20 - Math.random() * 100, vx: gust.dir * (240 + Math.random() * 380), vy: -(20 + Math.random() * 120), life: 0.6 + Math.random() * 0.8, size: 1 + Math.random() * 1.8, age: 0 })
          }
          // The three balls gather one after another, each swelling smoothly as its snow arrives.
          const bottom = smooth(man.grow / 0.46)
          const middle = smooth((man.grow - 0.27) / 0.46)
          const head = smooth((man.grow - 0.54) / 0.46)
          const bottomY = -26 * bottom
          const middleY = bottomY - 20 * bottom - 22 * middle
          const headY = middleY - 17 * middle - 16 * head
          // Dressing, once he is whole: arms, then scarf, then face, then the hat drops on.
          const arms = settle(man.dress / 0.35)
          const scarf = settle((man.dress - 0.2) / 0.35)
          const face = smooth((man.dress - 0.4) / 0.3)
          const hat = smooth((man.dress - 0.6) / 0.45)
          const waving = man.dress - 1.1
          const wave = waving > 0 && waving < 4 ? Math.sin(waving * 7) * smooth(waving / 0.4) * smooth((4 - waving) / 1.2) : 0

          c.save()
          c.translate(man.x + gust.dir * man.gone * 70, height - 8)
          c.rotate(gust.dir * man.gone * 0.5 + Math.sin(seconds * 0.9) * 0.012)
          c.globalAlpha = 1 - man.gone
          const ball = (y: number, radius: number) => {
            if (radius < 0.5) return
            // A faint glow behind, so he sits in the night rather than on top of it.
            const halo = c.createRadialGradient(0, y, radius * 0.7, 0, y, radius * 1.5)
            halo.addColorStop(0, 'rgba(170,210,250,0.22)')
            halo.addColorStop(1, 'rgba(170,210,250,0)')
            c.fillStyle = halo
            c.beginPath()
            c.arc(0, y, radius * 1.5, 0, Math.PI * 2)
            c.fill()
            const snow = c.createRadialGradient(-radius * 0.38, y - radius * 0.42, radius * 0.08, 0, y, radius)
            snow.addColorStop(0, '#ffffff')
            snow.addColorStop(0.62, '#e6f1fb')
            snow.addColorStop(1, '#9fc0e2')
            c.fillStyle = snow
            c.beginPath()
            c.arc(0, y, radius, 0, Math.PI * 2)
            c.fill()
          }
          const twig = (fromX: number, fromY: number, angle: number) => {
            if (arms <= 0) return
            c.save()
            c.translate(fromX, fromY)
            c.rotate(angle)
            c.scale(arms, arms)
            c.strokeStyle = '#6a5240'
            c.lineWidth = 2.6
            c.lineCap = 'round'
            c.beginPath()
            c.moveTo(0, 0)
            c.lineTo(0, -30)
            c.moveTo(0, -22)
            c.lineTo(-7, -31)
            c.moveTo(0, -24)
            c.lineTo(6, -33)
            c.stroke()
            c.restore()
          }
          twig(-18, -70, -1.05)
          twig(18, -72, 0.75 + wave * 0.45)
          ball(bottomY, 31 * bottom)
          ball(middleY, 23 * middle)
          ball(headY, 16 * head)
          if (scarf > 0) {
            // A scarf the colour of the aurora, with one end hanging.
            c.save()
            c.translate(0, -87)
            c.scale(scarf, scarf)
            c.fillStyle = '#4fd0c0'
            c.beginPath()
            c.ellipse(0, 0, 17, 5.5, 0, 0, Math.PI * 2)
            c.fill()
            c.beginPath()
            c.roundRect(8, -1, 8, 22, 3)
            c.fill()
            c.restore()
          }
          if (face > 0) {
            const before = c.globalAlpha
            c.globalAlpha = before * face
            // Coal for eyes, smile and buttons.
            c.fillStyle = '#12202e'
            for (const [x, y, r] of [[-5.5, -105, 2], [5.5, -105, 2], [-6, -96.5, 1.1], [-2, -94.6, 1.1], [2, -94.6, 1.1], [6, -96.5, 1.1], [0, -76, 2], [0, -64, 2]]) {
              c.beginPath()
              c.arc(x, y, r, 0, Math.PI * 2)
              c.fill()
            }
            // A carrot, which grows out as it appears.
            c.fillStyle = '#ff9a3c'
            c.beginPath()
            c.moveTo(0, -102.5)
            c.lineTo(15 * face, -99.5)
            c.lineTo(0, -98)
            c.fill()
            c.globalAlpha = before
          }
          if (hat > 0) {
            // A hat with a gold band and a little snow on top; it drops the last few pixels onto his head.
            const before = c.globalAlpha
            c.globalAlpha = before * Math.min(hat * 2, 1)
            c.save()
            c.translate(0, -(1 - settle(hat)) * 26)
            c.fillStyle = '#10243c'
            c.beginPath()
            c.ellipse(0, -114, 18, 4, 0, 0, Math.PI * 2)
            c.fill()
            c.beginPath()
            c.roundRect(-11, -136, 22, 23, 3)
            c.fill()
            c.fillStyle = '#ffcf3a'
            c.fillRect(-11, -120, 22, 4)
            c.fillStyle = '#ffffff'
            c.beginPath()
            c.ellipse(0, -136, 10, 3, 0, 0, Math.PI * 2)
            c.fill()
            c.restore()
            c.globalAlpha = before
          }
          c.restore()
        }
      }

      let lying = false
      for (const depth of pile) if (depth > 0.3) lying = true
      if (lying) {
        const bank = c.createLinearGradient(0, height - PILE_PEAK - 10, 0, height)
        bank.addColorStop(0, 'rgba(244,250,255,0.78)')
        bank.addColorStop(1, 'rgba(176,212,244,0.42)')
        c.globalAlpha = 1
        c.fillStyle = bank
        c.beginPath()
        c.moveTo(0, height)
        for (let column = 0; column < pile.length; column++) c.lineTo(column * PILE_STEP, height - 4 - pile[column])
        c.lineTo(width, height)
        c.fill()
      }

      // ---- snow falling
      for (const flake of flakes) {
        const sway = still ? 0 : Math.sin(seconds * 0.6 + flake.phase) * flake.sway
        if (!still) {
          flake.y += ((16 + flake.depth * 44) * dt) / height
          flake.x += (wind * (0.3 + flake.depth) * dt) / width
          flake.x = (flake.x + 1) % 1
          // Landing: the flake joins the pile under it, as a small heap, and a new one starts at the top.
          const column = Math.round((flake.x * width + sway) / PILE_STEP)
          const ground = height - 4 - (pile[column] ?? 0)
          if (flake.y * height >= ground || flake.y > 1.03) {
            if (want.piling && !blowing && column >= 0 && column < pile.length) {
              for (let near = -4; near <= 4; near++) {
                const at = column + near
                if (at >= 0 && at < pile.length) pile[at] = Math.min(pile[at] + flake.size * 2.1 * (1 - Math.abs(near) / 5), PILE_PEAK + 8)
              }
            }
            flake.y = -0.03
            flake.x = Math.random()
          }
        }
        const x = flake.x * width + sway + slide.x * flake.depth
        const y = flake.y * height + slide.y * flake.depth
        // A ripple from a click lifts the flakes it passes.
        const lift = flareAt(x, y)
        c.globalAlpha = Math.min(1, 0.28 + flake.depth * 0.5 + lift * 0.5)
        if (force > 0.15) {
          // In a gust a flake is a streak along the wind.
          c.strokeStyle = '#eef7ff'
          c.lineWidth = flake.size * 0.8
          c.lineCap = 'round'
          c.beginPath()
          c.moveTo(x, y)
          c.lineTo(x - gust.dir * force * (10 + flake.depth * 26), y - 2)
          c.stroke()
          continue
        }
        if (want.crystals && flake.size > 2.1) {
          // A near flake is a crystal, turning slowly as it falls and rocking with its sway.
          const reach = flake.size * (3.1 + lift * 2)
          const turn = flake.phase + (still ? 0 : seconds * ((flake.phase % 1) - 0.5) * 0.9 + Math.sin(seconds * 0.6 + flake.phase) * 0.35)
          c.save()
          c.translate(x, y)
          c.rotate(turn)
          c.drawImage(crystals[Math.floor(flake.phase * 10) % 3], -reach, -reach, reach * 2, reach * 2)
          c.restore()
          continue
        }
        // Further off, a flake is a soft grain: bright at the heart, fading out with no edge.
        const reach = flake.size * (2.2 + lift * 2)
        c.drawImage(soft, x - reach, y - reach, reach * 2, reach * 2)
      }

      // ---- snow the gust has lifted
      for (let index = spray.length - 1; index >= 0; index--) {
        const bit = spray[index]
        bit.life -= dt
        bit.age += dt
        if (bit.to) {
          // Carried by the wind for a moment, then drawn in a curve to where the snowman is gathering.
          const pull = smooth((bit.age - 0.15) / 0.5)
          const dx = bit.to.x - bit.x
          const dy = bit.to.y - bit.y
          const far = Math.hypot(dx, dy)
          if (far < 9 && pull > 0.5) {
            spray.splice(index, 1)
            continue
          }
          const speed = 380 + Math.min(far, 500) * 1.1
          const ease = Math.min(dt * (2 + pull * 7), 1) * pull
          bit.vx += ((dx / (far || 1)) * speed - bit.vx) * ease
          bit.vy += ((dy / (far || 1)) * speed - bit.vy) * ease
        } else {
          bit.vy += 60 * dt
        }
        if (bit.life <= 0 || bit.x < -20 || bit.x > width + 20) {
          spray.splice(index, 1)
          continue
        }
        bit.x += bit.vx * dt
        bit.y += bit.vy * dt
        c.globalAlpha = Math.min(bit.life * 1.4, 0.9) * Math.min(bit.age / 0.08, 1)
        const reach = bit.size * 2.6
        c.drawImage(soft, bit.x - reach, bit.y - reach, reach * 2, reach * 2)
      }

      // ---- stardust behind the pointer
      for (let index = dust.length - 1; index >= 0; index--) {
        const mote = dust[index]
        mote.age += dt
        if (mote.age >= DUST_LIFE) {
          dust.splice(index, 1)
          continue
        }
        mote.x += mote.vx * dt
        mote.y += mote.vy * dt
        const left = 1 - mote.age / DUST_LIFE
        c.globalAlpha = left * 0.85
        c.fillStyle = mote.warm ? '#ffe2a8' : '#e1f0fd'
        c.beginPath()
        c.arc(mote.x, mote.y, mote.size * (0.5 + left * 0.5), 0, Math.PI * 2)
        c.fill()
      }

      // The ring of each ripple, faint and widening.
      for (const ripple of ripples) {
        c.globalAlpha = Math.max(1 - ripple.age / 2.2, 0) * 0.35
        c.strokeStyle = '#ffe7b8'
        c.lineWidth = 1.5
        c.beginPath()
        c.arc(ripple.x, ripple.y, ripple.age * 520, 0, Math.PI * 2)
        c.stroke()
      }

      if (still || !want.shootingStars) return

      // ---- shooting stars
      nextMeteor -= dt
      if (nextMeteor <= 0) {
        const fire = Math.random() < 0.12
        const leftward = Math.random() < 0.7
        launch(width * (leftward ? 0.3 + Math.random() * 0.75 : Math.random() * 0.6), height * (Math.random() * 0.45 - 0.05), Math.PI * (0.08 + Math.random() * 0.22), leftward, fire)
        nextMeteor = 2.2 + Math.random() * 3.8
      }
      // A shower: a handful in quick succession, all falling the same way from one corner.
      nextShower -= dt
      if (nextShower <= 0 && shower.left === 0) {
        shower = { left: 6 + Math.floor(Math.random() * 5), gap: 0, angle: Math.PI * (0.14 + Math.random() * 0.12), fromRight: Math.random() < 0.6 }
        nextShower = 38 + Math.random() * 30
      }
      if (shower.left > 0) {
        shower.gap -= dt
        if (shower.gap <= 0) {
          const x = shower.fromRight ? width * (0.45 + Math.random() * 0.6) : width * (-0.05 + Math.random() * 0.6)
          launch(x, height * (Math.random() * 0.3 - 0.08), shower.angle + (Math.random() - 0.5) * 0.08, shower.fromRight)
          shower.left--
          shower.gap = 0.12 + Math.random() * 0.38
        }
      }

      c.lineCap = 'round'
      for (const meteor of meteors) {
        meteor.x += meteor.vx * dt
        meteor.y += meteor.vy * dt
        meteor.life -= dt
        // Fades in quickly as it appears, and out as it burns up.
        const age = meteor.span - meteor.life
        const bright = Math.max(Math.min(age / 0.12, 1, meteor.life / (meteor.span * 0.45)), 0)
        const tailX = meteor.x - meteor.vx * meteor.tail
        const tailY = meteor.y - meteor.vy * meteor.tail
        const tail = c.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
        tail.addColorStop(0, `rgba(${meteor.tint},${bright})`)
        tail.addColorStop(0.3, `rgba(${meteor.tint},${bright * 0.45})`)
        tail.addColorStop(1, `rgba(${meteor.tint},0)`)
        c.globalAlpha = 1
        c.strokeStyle = tail
        c.lineWidth = meteor.width
        c.beginPath()
        c.moveTo(meteor.x, meteor.y)
        c.lineTo(tailX, tailY)
        c.stroke()
        // The head: a point of light with a halo.
        const head = c.createRadialGradient(meteor.x, meteor.y, 0, meteor.x, meteor.y, meteor.width * 5)
        head.addColorStop(0, `rgba(255,255,255,${bright})`)
        head.addColorStop(0.3, `rgba(${meteor.tint},${bright * 0.5})`)
        head.addColorStop(1, `rgba(${meteor.tint},0)`)
        c.fillStyle = head
        c.beginPath()
        c.arc(meteor.x, meteor.y, meteor.width * 5, 0, Math.PI * 2)
        c.fill()
        if (meteor.fire) {
          if (sparks.length < 160 && Math.random() < 0.7) {
            sparks.push({ x: meteor.x, y: meteor.y, vx: -meteor.vx * 0.12 + (Math.random() - 0.5) * 60, vy: -meteor.vy * 0.12 + (Math.random() - 0.5) * 60, life: 0.5 + Math.random() * 0.5 })
          }
          if (meteor.life <= 0) flashes.push({ x: meteor.x, y: meteor.y, age: 0 })
        }
      }
      for (let i = meteors.length - 1; i >= 0; i--) if (meteors[i].life <= 0) meteors.splice(i, 1)

      for (const spark of sparks) {
        spark.x += spark.vx * dt
        spark.y += spark.vy * dt
        spark.vy += 40 * dt
        spark.life -= dt
        c.globalAlpha = Math.max(spark.life, 0)
        c.fillStyle = '#ffe2aa'
        c.fillRect(spark.x - 0.8, spark.y - 0.8, 1.6, 1.6)
      }
      for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i].life <= 0) sparks.splice(i, 1)

      for (const flash of flashes) {
        flash.age += dt
        const fade = Math.max(1 - flash.age / 0.5, 0)
        const burst = c.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, 26 + flash.age * 90)
        burst.addColorStop(0, `rgba(255,244,214,${fade * 0.9})`)
        burst.addColorStop(1, 'rgba(255,226,170,0)')
        c.globalAlpha = 1
        c.fillStyle = burst
        c.beginPath()
        c.arc(flash.x, flash.y, 26 + flash.age * 90, 0, Math.PI * 2)
        c.fill()
      }
      for (let i = flashes.length - 1; i >= 0; i--) if (flashes[i].age > 0.5) flashes.splice(i, 1)
    }

    resize()
    window.addEventListener('resize', resize)
    if (want.pointer) {
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerdown', onDown)
      document.documentElement.addEventListener('pointerleave', onLeave)
      window.addEventListener('pointerup', onLift)
      window.addEventListener('pointercancel', onLift)
    }
    // Every frame the screen shows, or (efficiency mode) a few times a second from a timer.
    let timer = 0
    if (want.fps === 0) frame = requestAnimationFrame(draw)
    // Held still as well, it only needs looking at again now and then (the galaxy page opening, a song ending).
    else timer = window.setInterval(() => paint(performance.now()), still ? 1000 : 1000 / want.fps)
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(timer)
      element.parentElement?.style.removeProperty('--sky-x')
      element.parentElement?.style.removeProperty('--sky-y')
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('pointerup', onLift)
      window.removeEventListener('pointercancel', onLift)
    }
  }, [look])

  return <canvas ref={canvas} className="sky" aria-hidden="true" />
}
