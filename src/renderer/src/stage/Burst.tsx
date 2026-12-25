import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

export interface BurstHandle {
  /** Throw `count` stars outward from a point given as fractions of the screen. */
  fire(x: number, y: number, count: number): void
  /** Start or stop a steady fall of stars from the top. */
  rain(on: boolean): void
}

interface Star {
  x: number
  y: number
  vx: number
  vy: number
  spin: number
  angle: number
  size: number
  life: number
  color: string
}

const COLORS = ['#ffcf3a', '#fff0b0', '#ff375f', '#ffffff', '#53e0ff']

/** A full-screen canvas of four-pointed stars: bursts on demand, and a gentle rain. */
export const Burst = forwardRef<BurstHandle>(function Burst(_props, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stars = useRef<Star[]>([])
  const raining = useRef(false)

  useImperativeHandle(ref, () => ({
    fire(x, y, count) {
      const { clientWidth: width, clientHeight: height } = canvas.current!
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2
        const speed = 180 + Math.random() * 620
        stars.current.push({
          x: x * width,
          y: y * height,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 220,
          spin: (Math.random() - 0.5) * 8,
          angle: Math.random() * Math.PI,
          size: 5 + Math.random() * 11,
          life: 1,
          color: COLORS[i % COLORS.length],
        })
      }
    },
    rain(on) {
      raining.current = on
    },
  }))

  useEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')!
    let frame = 0
    let last = performance.now()
    const resize = () => {
      const ratio = window.devicePixelRatio || 1
      element.width = element.clientWidth * ratio
      element.height = element.clientHeight * ratio
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const { clientWidth: width, clientHeight: height } = element
      context.clearRect(0, 0, width, height)

      if (raining.current && stars.current.length < 140 && Math.random() < 0.35) {
        stars.current.push({
          x: Math.random() * width,
          y: -20,
          vx: (Math.random() - 0.5) * 40,
          vy: 90 + Math.random() * 120,
          spin: (Math.random() - 0.5) * 3,
          angle: 0,
          size: 4 + Math.random() * 8,
          life: 1.6,
          color: COLORS[Math.floor(Math.random() * 2)],
        })
      }

      stars.current = stars.current.filter((star) => star.life > 0 && star.y < height + 40)
      for (const star of stars.current) {
        star.vy += 520 * dt // gravity
        star.vx *= 1 - 0.9 * dt // air
        star.x += star.vx * dt
        star.y += star.vy * dt
        star.angle += star.spin * dt
        star.life -= dt * 0.55
        context.save()
        context.translate(star.x, star.y)
        context.rotate(star.angle)
        context.globalAlpha = Math.min(star.life, 1)
        context.fillStyle = star.color
        context.beginPath()
        for (let point = 0; point < 8; point++) {
          const radius = point % 2 === 0 ? star.size : star.size * 0.3
          const angle = (Math.PI / 4) * point
          context.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
        }
        context.closePath()
        context.fill()
        context.restore()
      }
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={canvas} className="burst" aria-hidden="true" />
})
