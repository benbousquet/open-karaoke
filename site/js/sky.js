// The sky behind the page, after the app's own (src/renderer/src/Sky.tsx):
// stars, snow whose near flakes are six-armed crystals, snow that lies along
// the bottom of the window until a gust carries it off, and now and then a
// snowman made of what the gust lifts.
//
// Two canvases: `sky` sits behind the page (stars and falling snow), `ground`
// lies along the window's bottom edge in front of it (the bank, the spray and
// the snowman), so words never have to be read through lying snow from behind.

/** The lying snow is kept as a depth every this many pixels across. */
const PILE_STEP = 6
/** A gust comes once the snow lies this deep on average, or this deep anywhere, in pixels. */
const PILE_FULL = 15
const PILE_PEAK = 38
/** How long a gust blows, in seconds. */
const GUST = 4.5
/** This often, a gust gathers the snow it lifts into a snowman instead of carrying it off. */
const SNOWMAN_CHANCE = 0.6
/** The snowman is drawn at this share of the app's size, so he stays clear of the words. */
const SNOWMAN_SCALE = 0.72

const smooth = (value) => {
  const t = Math.min(Math.max(value, 0), 1)
  return t * t * (3 - 2 * t)
}
const settle = (value) => {
  const t = Math.min(Math.max(value, 0), 1) - 1
  return 1 + 2.7 * t ** 3 + 1.7 * t ** 2
}

/** One soft-edged grain of snow, drawn once and stamped for every grain in the air. */
function grain() {
  const sheet = document.createElement('canvas')
  sheet.width = sheet.height = 32
  const c = sheet.getContext('2d')
  const soft = c.createRadialGradient(16, 16, 0, 16, 16, 16)
  soft.addColorStop(0, 'rgba(255,255,255,1)')
  soft.addColorStop(0.28, 'rgba(240,248,255,0.85)')
  soft.addColorStop(0.6, 'rgba(205,230,255,0.22)')
  soft.addColorStop(1, 'rgba(205,230,255,0)')
  c.fillStyle = soft
  c.fillRect(0, 0, 32, 32)
  return sheet
}

/** A snow crystal drawn once: six arms alike, as real ones have, differing in their branches. */
function crystal(kind) {
  const size = 96
  const sheet = document.createElement('canvas')
  sheet.width = sheet.height = size
  const c = sheet.getContext('2d')
  c.translate(size / 2, size / 2)
  c.strokeStyle = '#f4faff'
  c.lineCap = 'round'
  c.shadowColor = 'rgba(170,215,255,0.9)'
  c.shadowBlur = 5
  const reach = size * 0.42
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

/** The stars, drawn once onto a sheet the size of the window. */
function starSheet(width, height, ratio) {
  const sheet = document.createElement('canvas')
  sheet.width = Math.round(width * ratio)
  sheet.height = Math.round(height * ratio)
  const c = sheet.getContext('2d')
  c.scale(ratio, ratio)
  const count = Math.round((width * height) / 5200)
  const tints = ['#eaf3ff', '#eaf3ff', '#eaf3ff', '#cfe4ff', '#ffe9b0', '#ffd7e0']
  for (let index = 0; index < count; index++) {
    const x = Math.random() * width
    const y = Math.random() ** 1.3 * height
    const size = 0.4 + Math.random() ** 3 * 1.5
    c.globalAlpha = 0.25 + Math.random() * 0.6
    c.fillStyle = tints[Math.floor(Math.random() * tints.length)]
    c.beginPath()
    c.arc(x, y, size, 0, Math.PI * 2)
    c.fill()
  }
  c.globalAlpha = 1
  return sheet
}

/**
 * Starts the sky. Returns `gust()`, which sends a gust through at once.
 * With reduced motion asked for, one still picture is drawn and nothing moves.
 */
export function startSky(skyCanvas, groundCanvas) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const c = skyCanvas.getContext('2d')
  const g = groundCanvas.getContext('2d')
  const soft = grain()
  const crystals = [crystal(0), crystal(1), crystal(2)]

  let width = 0
  let height = 0
  let groundHeight = 0
  let ratio = 1
  let stars = null
  let pile = new Float32Array(0)
  let wind = 0
  let gust = { dir: 0, age: 0 }
  let calm = 0
  let snowman = null
  let pointerX = null
  const spray = []
  // A few stars that glimmer; the rest are painted once.
  let bright = []

  const flakes = Array.from({ length: 120 }, () => {
    const depth = Math.random() ** 1.6
    return { x: Math.random(), y: Math.random(), size: 0.9 + depth * 2.6, depth, phase: Math.random() * Math.PI * 2, sway: 8 + Math.random() * 22 }
  })

  function resize() {
    const nextWidth = window.innerWidth
    const nextHeight = window.innerHeight
    // A phone's address bar sliding away changes the height a little: not worth new stars.
    const same = nextWidth === width && Math.abs(nextHeight - height) < 120 && stars
    width = nextWidth
    height = nextHeight
    groundHeight = groundCanvas.clientHeight
    ratio = Math.min(window.devicePixelRatio || 1, 2)
    skyCanvas.width = Math.round(width * ratio)
    skyCanvas.height = Math.round(height * ratio)
    groundCanvas.width = Math.round(width * ratio)
    groundCanvas.height = Math.round(groundHeight * ratio)
    if (!same) {
      stars = starSheet(width, height + 140, ratio)
      bright = Array.from({ length: Math.round(width / 60) + 6 }, () => ({
        x: Math.random() * width,
        y: Math.random() ** 1.2 * height * 0.9,
        size: 1 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        speed: 0.6 + Math.random() * 1.6,
        warm: Math.random() < 0.25,
      }))
    }
    const columns = Math.ceil(width / PILE_STEP) + 1
    if (pile.length !== columns) {
      const next = new Float32Array(columns)
      for (let column = 0; column < columns; column++) next[column] = pile[Math.min(Math.round((column / columns) * pile.length), pile.length - 1)] || 0
      pile = next
    }
    if (still) paint(0, 0)
  }

  function paint(seconds, dt) {
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.clearRect(0, 0, width, height)
    c.globalAlpha = 1
    if (stars) c.drawImage(stars, 0, 0, width, height + 140)
    for (const star of bright) {
      const light = still ? 0.8 : 0.55 + 0.45 * Math.sin(seconds * star.speed + star.phase)
      c.globalAlpha = light
      c.strokeStyle = star.warm ? '#ffe2a0' : '#e6f2ff'
      c.lineWidth = 1
      const reach = star.size * (3 + light * 3)
      c.beginPath()
      c.moveTo(star.x - reach, star.y)
      c.lineTo(star.x + reach, star.y)
      c.moveTo(star.x, star.y - reach)
      c.lineTo(star.x, star.y + reach)
      c.stroke()
      c.fillStyle = '#ffffff'
      c.beginPath()
      c.arc(star.x, star.y, star.size, 0, Math.PI * 2)
      c.fill()
    }

    // ---- the wind, and now and then a gust
    if (!still && gust.dir === 0) {
      calm += dt
      let total = 0
      let peak = 0
      for (const depth of pile) {
        total += depth
        if (depth > peak) peak = depth
      }
      if (calm > 8 && (total / Math.max(pile.length, 1) > PILE_FULL || peak > PILE_PEAK)) blow()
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
    const steady = (pointerX === null ? 0 : (pointerX / width - 0.5) * 46) + Math.sin(seconds * 0.17) * 14
    wind += (steady + gust.dir * force * 620 - wind) * Math.min(dt * (blowing ? 3 : 0.8), 1)

    // ---- snow lying where it fell
    const floor = groundHeight
    if (blowing) {
      // The gust strips the pile from the windward side across, throwing the snow up and along.
      const front = Math.min(gust.age / (GUST * 0.7), 1) * pile.length
      const building = snowman && !snowman.leaving && snowman.grow < 1
      for (let column = 0; column < pile.length; column++) {
        const reached = gust.dir > 0 ? column < front : pile.length - column < front
        if (!reached || pile[column] < 0.05) continue
        const lost = pile[column] * Math.min(dt * 3.2, 1)
        pile[column] -= lost
        if (spray.length < 360 && Math.random() < lost * 0.9) {
          spray.push({
            x: column * PILE_STEP,
            y: floor - 6 - pile[column],
            vx: gust.dir * (260 + Math.random() * 420),
            vy: -(30 + Math.random() * 150),
            life: building ? 3 : 0.7 + Math.random() * 0.9,
            size: 0.8 + Math.random() * 1.6,
            age: 0,
            to: building ? { x: snowman.x + (Math.random() - 0.5) * 20, y: floor - 12 - snowman.grow * 70 - Math.random() * 14 } : undefined,
          })
        }
      }
    } else if (!still) {
      // Loose snow slumps: each heap slowly levels out into its neighbours.
      for (let column = 1; column < pile.length - 1; column++) pile[column] += (pile[column - 1] + pile[column + 1] - 2 * pile[column]) * Math.min(dt * 1.5, 0.4)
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
          if (!blowing && column >= 0 && column < pile.length) {
            for (let near = -4; near <= 4; near++) {
              const at = column + near
              if (at >= 0 && at < pile.length) pile[at] = Math.min(pile[at] + flake.size * 1.5 * (1 - Math.abs(near) / 5), PILE_PEAK + 6)
            }
          }
          flake.y = -0.03
          flake.x = Math.random()
        }
      }
      const x = flake.x * width + sway
      const y = flake.y * height
      c.globalAlpha = Math.min(1, 0.28 + flake.depth * 0.5)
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
      if (flake.size > 2.1) {
        // A near flake is a crystal, turning slowly as it falls and rocking with its sway.
        const reach = flake.size * 3.1
        const turn = flake.phase + (still ? 0 : seconds * ((flake.phase % 1) - 0.5) * 0.9 + Math.sin(seconds * 0.6 + flake.phase) * 0.35)
        c.save()
        c.translate(x, y)
        c.rotate(turn)
        c.drawImage(crystals[Math.floor(flake.phase * 10) % 3], -reach, -reach, reach * 2, reach * 2)
        c.restore()
        continue
      }
      const reach = flake.size * 2.2
      c.drawImage(soft, x - reach, y - reach, reach * 2, reach * 2)
    }

    // ---- the ground, in front of the page
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    g.clearRect(0, 0, width, floor)
    if (snowman) drawSnowman(seconds, dt, blowing, floor)
    let lying = false
    for (const depth of pile) if (depth > 0.3) lying = true
    if (lying) {
      const bank = g.createLinearGradient(0, floor - PILE_PEAK - 10, 0, floor)
      bank.addColorStop(0, 'rgba(244,250,255,0.86)')
      bank.addColorStop(1, 'rgba(176,212,244,0.6)')
      g.globalAlpha = 1
      g.fillStyle = bank
      g.beginPath()
      g.moveTo(0, floor)
      for (let column = 0; column < pile.length; column++) g.lineTo(column * PILE_STEP, floor - 4 - pile[column])
      g.lineTo(width, floor)
      g.fill()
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
        if (far < 8) {
          spray.splice(index, 1)
          continue
        }
        bit.vx += ((dx / far) * 900 - bit.vx) * Math.min(dt * 5 * pull, 1)
        bit.vy += ((dy / far) * 900 - bit.vy) * Math.min(dt * 5 * pull, 1)
      } else {
        bit.vy += 160 * dt
      }
      bit.x += bit.vx * dt
      bit.y += bit.vy * dt
      if (bit.life <= 0 || bit.x < -20 || bit.x > width + 20) {
        spray.splice(index, 1)
        continue
      }
      g.globalAlpha = Math.min(bit.life * 2, 0.9)
      const reach = bit.size * 2.4
      g.drawImage(soft, bit.x - reach, bit.y - reach, reach * 2, reach * 2)
    }
    g.globalAlpha = 1
  }

  function drawSnowman(seconds, dt, blowing, floor) {
    const man = snowman
    if (man.leaving) man.gone += dt / 1.1
    else if (man.grow < 1) man.grow = blowing ? Math.max(man.grow, smooth((gust.age - 0.5) / (GUST - 1.1))) : 1
    else man.dress += dt
    if (man.gone >= 1) {
      snowman = null
      return
    }
    if (man.leaving && spray.length < 360 && Math.random() < 0.8) {
      spray.push({ x: man.x + (Math.random() - 0.5) * 30, y: floor - 16 - Math.random() * 74, vx: gust.dir * (240 + Math.random() * 380), vy: -(20 + Math.random() * 120), life: 0.6 + Math.random() * 0.8, size: 1 + Math.random() * 1.8, age: 0 })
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

    g.save()
    g.translate(man.x + gust.dir * man.gone * 70, floor - 8)
    g.scale(SNOWMAN_SCALE, SNOWMAN_SCALE)
    g.rotate(gust.dir * man.gone * 0.5 + Math.sin(seconds * 0.9) * 0.012)
    g.globalAlpha = 1 - man.gone
    const ball = (y, radius) => {
      if (radius < 0.5) return
      const snow = g.createRadialGradient(-radius * 0.38, y - radius * 0.42, radius * 0.08, 0, y, radius)
      snow.addColorStop(0, '#ffffff')
      snow.addColorStop(0.62, '#e6f1fb')
      snow.addColorStop(1, '#9fc0e2')
      g.fillStyle = snow
      g.beginPath()
      g.arc(0, y, radius, 0, Math.PI * 2)
      g.fill()
    }
    const twig = (fromX, fromY, angle) => {
      if (arms <= 0) return
      g.save()
      g.translate(fromX, fromY)
      g.rotate(angle)
      g.scale(arms, arms)
      g.strokeStyle = '#6a5240'
      g.lineWidth = 2.6
      g.lineCap = 'round'
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(0, -30)
      g.moveTo(0, -22)
      g.lineTo(-7, -31)
      g.moveTo(0, -24)
      g.lineTo(6, -33)
      g.stroke()
      g.restore()
    }
    twig(-18, -70, -1.05)
    twig(18, -72, 0.75 + wave * 0.45)
    ball(bottomY, 31 * bottom)
    ball(middleY, 23 * middle)
    ball(headY, 16 * head)
    if (scarf > 0) {
      // A red scarf, like the mascot's, with one end hanging.
      g.save()
      g.translate(0, -87)
      g.scale(scarf, scarf)
      g.fillStyle = '#e8374a'
      g.beginPath()
      g.ellipse(0, 0, 17, 5.5, 0, 0, Math.PI * 2)
      g.fill()
      g.beginPath()
      g.roundRect(8, -1, 8, 22, 3)
      g.fill()
      g.restore()
    }
    if (face > 0) {
      const before = g.globalAlpha
      g.globalAlpha = before * face
      // Coal for eyes, smile and buttons.
      g.fillStyle = '#12202e'
      for (const [x, y, r] of [
        [-5.5, -106, 1.9],
        [5.5, -106, 1.9],
        [-6, -98, 1.1],
        [-3, -96, 1.1],
        [0, -95.4, 1.1],
        [3, -96, 1.1],
        [6, -98, 1.1],
        [0, -72, 2],
        [0, -62, 2],
      ]) {
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
      }
      // A carrot.
      g.fillStyle = '#ff9a3c'
      g.beginPath()
      g.moveTo(0, -103.5)
      g.lineTo(11, -101)
      g.lineTo(0, -99.5)
      g.fill()
      g.globalAlpha = before
    }
    if (hat > 0) {
      const before = g.globalAlpha
      g.globalAlpha = before * Math.min(hat * 2, 1)
      g.save()
      g.translate(0, -(1 - hat) * 44)
      g.fillStyle = '#16233a'
      g.beginPath()
      g.roundRect(-17, -116, 34, 4.5, 2)
      g.fill()
      g.beginPath()
      g.roundRect(-11, -136, 22, 23, 3)
      g.fill()
      g.fillStyle = '#ffcf3a'
      g.fillRect(-11, -120, 22, 4)
      g.restore()
      g.globalAlpha = before
    }
    g.restore()
  }

  /** A gust: a snowman already standing goes with it; otherwise it may build one, out at the side of a wide window. */
  function blow() {
    if (still || gust.dir !== 0) return
    gust = { dir: Math.random() < 0.5 ? -1 : 1, age: 0 }
    if (snowman) snowman.leaving = true
    else if (width >= 720 && Math.random() < SNOWMAN_CHANCE) {
      const side = Math.random() < 0.5 ? 0.05 + Math.random() * 0.06 : 0.89 + Math.random() * 0.06
      snowman = { x: width * side, grow: 0, dress: 0, leaving: false, gone: 0 }
    }
  }

  let last = 0
  let frame = 0
  function tick(now) {
    const seconds = now / 1000
    const dt = Math.min(seconds - last, 0.05)
    last = seconds
    paint(seconds, dt)
    frame = requestAnimationFrame(tick)
  }

  resize()
  addEventListener('resize', resize)
  if (still) {
    // One still picture: a little snow already lying, nothing moving.
    for (let column = 0; column < pile.length; column++) pile[column] = 7 + Math.sin(column * 0.09) * 4 + Math.sin(column * 0.023) * 3
    paint(0, 0)
  } else {
    addEventListener('pointermove', (event) => (pointerX = event.clientX), { passive: true })
    document.addEventListener('pointerleave', () => (pointerX = null))
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(frame)
      if (!document.hidden) {
        last = performance.now() / 1000
        frame = requestAnimationFrame(tick)
      }
    })
    last = performance.now() / 1000
    frame = requestAnimationFrame(tick)
  }

  return { gust: blow, still }
}
