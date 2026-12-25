import { useEffect, useRef, type RefObject } from 'react'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from '../starlight'

interface Star {
  x: number
  y: number
  /** 0.3 far and faint, 1 near and bright. */
  depth: number
  light: Glimmer
  rays: boolean
  tint: string
}

/** A small repeatable random-number source, so the sky looks the same every song. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

/**
 * Stars behind the lyrics, for songs that have no video of their own.
 *
 * They twinkle and drift slowly, and now and then one falls. They also listen:
 * `energy` is how loud the microphone is right now (0 to 1), and the whole sky
 * brightens a little while someone is singing.
 */
export function StageStars({ energy }: { energy: RefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const random = seeded(2024)
    const stars: Star[] = Array.from({ length: 170 }, () => ({
      x: random(),
      y: random(),
      depth: 0.3 + random() * 0.7,
      light: makeGlimmer(random),
      rays: random() < 0.07,
      tint: random() < 0.3 ? '255,230,189' : random() < 0.5 ? '190,208,255' : '226,231,255',
    }))
    let width = 0
    let height = 0
    let frame = 0
    let last = performance.now()
    // The sky's brightness follows the voice, but smoothly: up quickly, down slowly.
    let lift = 0
    let meteor: { x: number; y: number; vx: number; vy: number; life: number; span: number } | null = null
    let nextMeteor = 5

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = element.clientWidth
      height = element.clientHeight
      element.width = width * ratio
      element.height = height * ratio
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const draw = (now: number) => {
      if (!still) frame = requestAnimationFrame(draw)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const seconds = now / 1000
      const heard = Math.min(Math.max(energy.current ?? 0, 0), 1)
      lift += (heard - lift) * Math.min(dt * (heard > lift ? 6 : 1.2), 1)

      c.clearRect(0, 0, width, height)
      c.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        if (!still) star.x = (star.x - star.depth * dt * 0.0035 + 1) % 1 // nearer stars drift faster
        // Only the nearer stars flash; the far ones just flicker.
        if (!still) glimmer(star.light, seconds, star.depth > 0.55)
        const alpha = (still ? 0.7 : star.light.shine) * star.depth * (0.45 + 0.55 * lift)
        paintStar(c, star.x * width, star.y * height, star.depth * (1.4 + lift * 0.5), alpha, star.tint, star.light.glint, star.rays)
      }

      // A falling star every so often, high on the screen, clear of the words.
      if (!still) {
        nextMeteor -= dt
        if (!meteor && nextMeteor <= 0) {
          const angle = Math.PI * (0.12 + Math.random() * 0.16)
          const speed = 620 + Math.random() * 420
          const span = 0.7 + Math.random() * 0.4
          meteor = { x: width * (0.35 + Math.random() * 0.6), y: height * (0.3 + Math.random() * 0.2), vx: -Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: span, span }
          nextMeteor = 6 + Math.random() * 9
        }
      }
      if (meteor) {
        meteor.x += meteor.vx * dt
        meteor.y += meteor.vy * dt
        meteor.life -= dt
        const shine = Math.min((meteor.span - meteor.life) * 8, 1) * Math.min(Math.max(meteor.life, 0) * 3, 1)
        const tailX = meteor.x - meteor.vx * 0.18
        const tailY = meteor.y - meteor.vy * 0.18
        const tail = c.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
        tail.addColorStop(0, `rgba(255, 244, 220, ${shine * 0.9})`)
        tail.addColorStop(1, 'rgba(255, 244, 220, 0)')
        c.globalAlpha = 1
        c.strokeStyle = tail
        c.lineWidth = 1.8
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(meteor.x, meteor.y)
        c.lineTo(tailX, tailY)
        c.stroke()
        if (meteor.life <= 0) meteor = null
      }
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [energy])

  return <canvas ref={canvas} className="stage-stars" aria-hidden="true" />
}
