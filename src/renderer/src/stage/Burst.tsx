import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { crystal } from '../Sky'

export interface BurstHandle {
  /** Throw `count` pieces outward from a point given as fractions of the screen. */
  fire(x: number, y: number, count: number): void
  /** Start or stop a steady fall of lit snow from the top. */
  rain(on: boolean): void
}

/** What a piece is: a splinter of ice, a snow crystal, or a spark of gold light. */
type Kind = 'shard' | 'crystal' | 'spark'

interface Piece {
  kind: Kind
  x: number
  y: number
  vx: number
  vy: number
  spin: number
  angle: number
  size: number
  life: number
  /** Which crystal, or which ice colour. */
  look: number
}

const ICE = ['#ffffff', '#d9efff', '#a9d8ff']
/** How hard each kind falls, and how much the air holds it back: ice drops, snow drifts. */
const WEIGHT: Record<Kind, { gravity: number; air: number }> = {
  shard: { gravity: 520, air: 0.9 },
  crystal: { gravity: 170, air: 1.9 },
  spark: { gravity: 300, air: 1.3 },
}

/** A spark of warm light, drawn once and stamped for every spark in the air. */
function spark(): HTMLCanvasElement {
  const sheet = document.createElement('canvas')
  sheet.width = sheet.height = 32
  const c = sheet.getContext('2d')!
  const glow = c.createRadialGradient(16, 16, 0, 16, 16, 16)
  glow.addColorStop(0, 'rgba(255, 250, 225, 1)')
  glow.addColorStop(0.3, 'rgba(255, 214, 90, 0.9)')
  glow.addColorStop(0.65, 'rgba(255, 184, 31, 0.25)')
  glow.addColorStop(1, 'rgba(255, 184, 31, 0)')
  c.fillStyle = glow
  c.fillRect(0, 0, 32, 32)
  return sheet
}

/**
 * A full-screen canvas for the moment the score lands: ice breaking. Each burst
 * throws splinters of ice, snow crystals and sparks of gold; the rain is a
 * slow fall of crystals and gold light. It only draws while something is in
 * the air.
 */
export const Burst = forwardRef<BurstHandle>(function Burst(_props, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pieces = useRef<Piece[]>([])
  const raining = useRef(false)
  /** Starts the drawing if it has stopped. Set once the canvas is ready. */
  const wake = useRef<() => void>(() => undefined)

  useImperativeHandle(ref, () => ({
    fire(x, y, count) {
      const { clientWidth: width, clientHeight: height } = canvas.current!
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2
        const kind: Kind = i % 4 === 0 ? 'spark' : i % 3 === 0 ? 'crystal' : 'shard'
        const speed = (180 + Math.random() * 620) * (kind === 'crystal' ? 1.3 : 1)
        pieces.current.push({
          kind,
          x: x * width,
          y: y * height,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 220,
          spin: (Math.random() - 0.5) * (kind === 'crystal' ? 3 : 8),
          angle: Math.random() * Math.PI,
          size: kind === 'crystal' ? 8 + Math.random() * 10 : kind === 'spark' ? 5 + Math.random() * 7 : 5 + Math.random() * 10,
          life: 1,
          look: Math.floor(Math.random() * 3),
        })
      }
      wake.current()
    },
    rain(on) {
      raining.current = on
      if (on) wake.current()
    },
  }))

  useEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')!
    const crystals = [crystal(0), crystal(1), crystal(2)]
    const gold = spark()
    let frame = 0
    let running = false
    let last = 0
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      element.width = element.clientWidth * ratio
      element.height = element.clientHeight * ratio
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const { clientWidth: width, clientHeight: height } = element
      context.clearRect(0, 0, width, height)

      if (raining.current && pieces.current.length < 140 && Math.random() < 0.35) {
        const kind: Kind = Math.random() < 0.45 ? 'spark' : 'crystal'
        pieces.current.push({
          kind,
          x: Math.random() * width,
          y: -20,
          vx: (Math.random() - 0.5) * 60,
          vy: 60 + Math.random() * 90,
          spin: (Math.random() - 0.5) * 2,
          angle: 0,
          size: kind === 'spark' ? 3 + Math.random() * 5 : 6 + Math.random() * 9,
          life: 2.4,
          look: Math.floor(Math.random() * 3),
        })
      }

      pieces.current = pieces.current.filter((piece) => piece.life > 0 && piece.y < height + 40)
      for (const piece of pieces.current) {
        const { gravity, air } = WEIGHT[piece.kind]
        piece.vy += gravity * dt
        piece.vx *= 1 - air * dt
        if (piece.kind !== 'shard') piece.vy *= 1 - air * 0.5 * dt // snow and light float down
        piece.x += piece.vx * dt
        piece.y += piece.vy * dt
        piece.angle += piece.spin * dt
        piece.life -= dt * 0.55
        context.globalAlpha = Math.min(piece.life, 1)
        if (piece.kind === 'spark') {
          const reach = piece.size
          context.drawImage(gold, piece.x - reach, piece.y - reach, reach * 2, reach * 2)
          continue
        }
        context.save()
        context.translate(piece.x, piece.y)
        context.rotate(piece.angle)
        if (piece.kind === 'crystal') {
          context.drawImage(crystals[piece.look], -piece.size, -piece.size, piece.size * 2, piece.size * 2)
        } else {
          // A splinter: a long thin diamond, one half of it catching the light.
          const long = piece.size
          const wide = piece.size * 0.3
          context.fillStyle = ICE[piece.look]
          context.beginPath()
          context.moveTo(0, -long)
          context.lineTo(wide, 0)
          context.lineTo(0, long * 0.7)
          context.lineTo(-wide, 0)
          context.closePath()
          context.fill()
          context.fillStyle = 'rgba(255, 255, 255, 0.75)'
          context.beginPath()
          context.moveTo(0, -long)
          context.lineTo(wide, 0)
          context.lineTo(0, long * 0.7)
          context.closePath()
          context.fill()
        }
        context.restore()
      }
      context.globalAlpha = 1
      // Nothing left in the air: stop until the next burst.
      if (pieces.current.length > 0 || raining.current) frame = requestAnimationFrame(draw)
      else running = false
    }
    wake.current = () => {
      if (running) return
      running = true
      last = performance.now()
      frame = requestAnimationFrame(draw)
    }
    if (pieces.current.length > 0 || raining.current) wake.current()
    return () => {
      wake.current = () => undefined
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvas} className="burst" aria-hidden="true" />
})
