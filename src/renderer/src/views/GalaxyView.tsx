import { layoutGalaxy, type Galaxy } from '@shared/galaxy'
import { t } from '@shared/i18n'
import { formatDuration, type AppState, type LibrarySong } from '@shared/types'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Attempt } from '../App'
import { CloseIcon, PlusIcon, StarIcon } from '../icons'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from '../starlight'

interface Props {
  state: AppState
  singer: string
  attempt: Attempt
  onSing(songId: string): void
  onNotice(message: string): void
  /** Go to the Songs page, to add the first song. */
  onSongs(): void
}

/** A colour for each genre in turn, as "r,g,b": pale, so stars stay stars. The last is for songs of unknown genre. */
const TINTS = ['255,216,150', '166,208,255', '255,178,200', '158,240,214', '206,184,255', '255,194,154', '176,236,255', '236,238,168']
const UNKNOWN_TINT = '204,208,226'

/** Pixels per step: how far in and out the view goes, and where the artists' names appear. */
const MIN_SCALE = 9
const MAX_SCALE = 96
const NAMES_FROM_SCALE = 17
/** Fitting everything in never zooms closer than this, and keeps clear of the title and the card. */
const FIT_SCALE = 62
const FIT_TOP = 132
const FIT_SIDES = 80
const FIT_BOTTOM = 96
/** How fast stars glide to a new place (when a genre arrives, say), per second. */
const GLIDE = 5

interface Camera {
  scale: number
  x: number
  y: number
}

/** Fine dust along two spiral arms, in steps from the core: the same every time. */
function spiralDust(reach: number): { x: number; y: number; size: number; alpha: number }[] {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  return Array.from({ length: 520 }, (_unused, index) => {
    const along = random() ** 0.8
    const angle = along * 5.4 + (index % 2) * Math.PI + (random() + random() - 1) * 0.5
    const distance = 0.6 + along * reach
    return { x: Math.cos(angle) * distance * 1.5, y: Math.sin(angle) * distance, size: 0.5 + random() * 0.9, alpha: (0.1 + random() * 0.3) * (1 - along * 0.55) }
  })
}

export function GalaxyView({ state, singer, attempt, onSing, onNotice, onSongs }: Props) {
  const songs = state.library
  const empty = songs.length === 0
  // The shape of the page, wide or tall, in tenths: the galaxy is spread to suit it.
  const [stretch, setStretch] = useState(1.5)
  const galaxy = useMemo<Galaxy>(
    () => layoutGalaxy(songs.map((song) => ({ id: song.id, artist: song.artist, genre: song.genre ?? null, plays: song.plays })), stretch),
    [songs, stretch],
  )
  const byId = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs])
  // Where each genre's cloud and name go, and each artist's name: worked out from the stars themselves.
  const marks = useMemo(() => {
    const around = (indices: number[]) => {
      const stars = indices.map((index) => galaxy.stars[index])
      const x = stars.reduce((sum, star) => sum + star.x, 0) / stars.length
      const y = stars.reduce((sum, star) => sum + star.y, 0) / stars.length
      return { x, y, top: Math.min(...stars.map((star) => star.y)), bottom: Math.max(...stars.map((star) => star.y)), spread: Math.max(...stars.map((star) => Math.hypot(star.x - x, star.y - y))) }
    }
    return {
      regions: galaxy.regions.map((region) => around(region.groups.flatMap((group) => galaxy.groups[group].stars))),
      groups: galaxy.groups.map((group) => around(group.stars)),
    }
  }, [galaxy])
  const tintOf = useCallback((region: number) => (galaxy.regions[region]?.genre == null ? UNKNOWN_TINT : TINTS[region % TINTS.length]), [galaxy])

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [moved, setMoved] = useState(false)
  const selected = selectedId ? byId.get(selectedId) : undefined

  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const camera = useRef<Camera>({ scale: 30, x: 0, y: 0 })
  const size = useRef({ width: 0, height: 0 })
  // Where each star is drawn now; it glides toward where the layout puts it.
  const shown = useRef(new Map<string, { x: number; y: number }>())
  const lights = useRef(new Map<string, Glimmer>())
  const live = useRef({ galaxy, marks, hoverId, selectedId, tintOf, moved })
  live.current = { galaxy, marks, hoverId, selectedId, tintOf, moved }
  const redraw = useRef<() => void>(() => undefined)

  /** The scale and place at which the whole galaxy is in view. */
  const fitted = useCallback((): Camera => {
    const { width, height } = size.current
    const { box, stars } = live.current.galaxy
    if (!width || stars.length === 0) return { scale: 30, x: 0, y: 0 }
    // Room is kept for the title above, for names under the lowest stars, and for the picked song's card.
    const scale = Math.min(Math.max(Math.min((width - FIT_SIDES) / (box.right - box.left + 2.2), (height - FIT_TOP - FIT_BOTTOM) / (box.bottom - box.top + 2.4)), MIN_SCALE), FIT_SCALE)
    return { scale, x: (-(box.left + box.right) / 2) * scale, y: (-(box.top + box.bottom) / 2) * scale + (FIT_TOP - FIT_BOTTOM) / 2 }
  }, [])

  /** Put the buttons and names where the canvas draws their stars. */
  const place = useCallback(() => {
    const root = frame.current
    if (!root) return
    const { width, height } = size.current
    const { scale, x, y } = camera.current
    const at = (wx: number, wy: number) => `translate(${(width / 2 + x + wx * scale).toFixed(1)}px, ${(height / 2 + y + wy * scale).toFixed(1)}px)`
    const { galaxy: sky, marks: where } = live.current
    root.querySelectorAll<HTMLElement>('[data-star]').forEach((element) => {
      const star = sky.stars[Number(element.dataset.star)]
      const here = star && (shown.current.get(star.id) ?? star)
      if (here) element.style.transform = at(here.x, here.y)
    })
    root.querySelectorAll<HTMLElement>('[data-region]').forEach((element) => {
      const region = where.regions[Number(element.dataset.region)]
      if (region) element.style.transform = at(region.x, region.top)
    })
    root.querySelectorAll<HTMLElement>('[data-group]').forEach((element) => {
      const group = where.groups[Number(element.dataset.group)]
      if (group) element.style.transform = at(group.x, group.bottom)
    })
    root.dataset.names = String(scale >= NAMES_FROM_SCALE)
  }, [])

  const moveCamera = useCallback(
    (next: Camera, byHand = true) => {
      const { reach } = live.current.galaxy
      const scale = Math.min(Math.max(next.scale, MIN_SCALE), MAX_SCALE)
      // The galaxy can be pushed aside but never out of sight.
      const limitX = reach.x * scale + size.current.width / 4
      const limitY = reach.y * scale + size.current.height / 4
      camera.current = { scale, x: Math.min(Math.max(next.x, -limitX), limitX), y: Math.min(Math.max(next.y, -limitY), limitY) }
      if (byHand !== live.current.moved) setMoved(byHand)
      place()
      redraw.current()
    },
    [place],
  )

  /** Zoom by `factor`, keeping the point under (px, py) where it is. */
  const zoom = useCallback(
    (factor: number, px = size.current.width / 2, py = size.current.height / 2) => {
      const { scale, x, y } = camera.current
      const next = Math.min(Math.max(scale * factor, MIN_SCALE), MAX_SCALE)
      const fromCentreX = px - size.current.width / 2
      const fromCentreY = py - size.current.height / 2
      moveCamera({ scale: next, x: fromCentreX - ((fromCentreX - x) * next) / scale, y: fromCentreY - ((fromCentreY - y) * next) / scale })
    },
    [moveCamera],
  )

  // ---- drawing
  useEffect(() => {
    const element = canvas.current
    const root = frame.current
    if (!element || !root) return
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let dust = spiralDust(1)
    let dustFor = 0
    let request = 0
    let last = 0

    const draw = (now: number) => {
      request = 0
      const seconds = still ? 0 : now / 1000
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0
      last = now
      const { galaxy: sky, marks: where, hoverId: hover, selectedId: chosen, tintOf: tint } = live.current
      const { width, height } = size.current
      const { scale, x: camX, y: camY } = camera.current
      const ratio = window.devicePixelRatio || 1
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.clearRect(0, 0, width, height)
      const sx = (wx: number) => width / 2 + camX + wx * scale
      const sy = (wy: number) => height / 2 + camY + wy * scale

      // Stars glide to where the layout now puts them; new ones are born in the core.
      let gliding = false
      const positions = sky.stars.map((star) => {
        let here = shown.current.get(star.id)
        if (!here) shown.current.set(star.id, (here = still ? { x: star.x, y: star.y } : { x: 0, y: 0 }))
        const dx = star.x - here.x
        const dy = star.y - here.y
        if (still || Math.hypot(dx, dy) < 0.004) {
          here.x = star.x
          here.y = star.y
        } else {
          const step = Math.min(1, dt * GLIDE)
          here.x += dx * step
          here.y += dy * step
          gliding = true
        }
        return here
      })
      if (shown.current.size > sky.stars.length) {
        const kept = new Set(sky.stars.map((star) => star.id))
        for (const id of shown.current.keys()) if (!kept.has(id)) shown.current.delete(id)
      }
      // How far the stars are from home, 0-1: threads and clouds fade in as they arrive.
      const astray = sky.stars.reduce((most, star, index) => Math.max(most, Math.hypot(star.x - positions[index].x, star.y - positions[index].y)), 0)
      const arrived = Math.max(0, 1 - astray / 1.5)

      // ---- the galaxy itself: a bright core and two dusty arms
      const reach = Math.max(sky.reach.x / 1.5, sky.reach.y, 4)
      if (dustFor !== reach) {
        dust = spiralDust(reach)
        dustFor = reach
      }
      c.globalAlpha = 1
      c.fillStyle = 'rgb(222,226,255)'
      for (const speck of dust) {
        c.globalAlpha = speck.alpha
        const side = speck.size * Math.min(1.6, Math.max(0.7, scale / 30))
        c.fillRect(sx(speck.x), sy(speck.y), side, side)
      }
      if (sky.core > 0) {
        const glowRadius = sky.core * scale * 2.6
        const light = c.createRadialGradient(sx(0), sy(0), 0, sx(0), sy(0), glowRadius)
        light.addColorStop(0, 'rgba(255,240,214,0.5)')
        light.addColorStop(0.18, 'rgba(255,214,190,0.2)')
        light.addColorStop(0.55, 'rgba(190,170,255,0.06)')
        light.addColorStop(1, 'rgba(190,170,255,0)')
        c.globalAlpha = 1
        c.fillStyle = light
        c.fillRect(sx(0) - glowRadius, sy(0) - glowRadius, glowRadius * 2, glowRadius * 2)
      }

      // ---- each genre's cloud
      const litStar = hover ?? chosen
      const lit = litStar ? sky.stars.find((star) => star.id === litStar) : undefined
      where.regions.forEach((region, index) => {
        const radius = (region.spread + 2.6) * scale
        const cloud = c.createRadialGradient(sx(region.x), sy(region.y), 0, sx(region.x), sy(region.y), radius)
        const strength = (lit?.region === index ? 0.3 : 0.2) * arrived
        cloud.addColorStop(0, `rgba(${tint(index)},${strength})`)
        cloud.addColorStop(0.55, `rgba(${tint(index)},${strength * 0.45})`)
        cloud.addColorStop(1, `rgba(${tint(index)},0)`)
        c.globalAlpha = 1
        c.fillStyle = cloud
        c.fillRect(sx(region.x) - radius, sy(region.y) - radius, radius * 2, radius * 2)
      })

      // ---- threads: stopping short of each star, as on a star chart
      c.lineCap = 'round'
      for (const link of sky.links) {
        const a = positions[link.a]
        const b = positions[link.b]
        const ax = sx(a.x)
        const ay = sy(a.y)
        const bx = sx(b.x)
        const by = sy(b.y)
        const length = Math.hypot(bx - ax, by - ay)
        const clear = Math.min(10, length * 0.28)
        if (length < 4) continue
        const ux = (bx - ax) / length
        const uy = (by - ay) / length
        const ofLit = lit != null && (link.kind === 'artist' ? sky.stars[link.a].group === lit.group || sky.stars[link.b].group === lit.group : sky.stars[link.a].region === lit.region)
        if (link.kind === 'artist') {
          c.setLineDash([])
          c.lineWidth = ofLit ? 1.4 : 1
          c.strokeStyle = `rgba(${tint(sky.stars[link.a].region)},1)`
          c.globalAlpha = (ofLit ? 0.85 : 0.4) * arrived
        } else {
          c.setLineDash([1.5, 6])
          c.lineWidth = 1.2
          c.strokeStyle = `rgba(${tint(sky.stars[link.a].region)},1)`
          c.globalAlpha = (ofLit ? 0.55 : 0.26) * arrived
        }
        c.beginPath()
        c.moveTo(ax + ux * clear, ay + uy * clear)
        c.lineTo(bx - ux * clear, by - uy * clear)
        c.stroke()
      }
      c.setLineDash([])

      // ---- the stars
      const grow = Math.min(1.5, Math.max(0.8, scale / 30))
      sky.stars.forEach((star, index) => {
        let light = lights.current.get(star.id)
        if (!light) {
          let seed = index * 7919 + 13
          lights.current.set(star.id, (light = makeGlimmer(() => (seed = (seed * 16807) % 2147483647) / 2147483647)))
        }
        if (!still) glimmer(light, seconds)
        else light.shine = 0.85
        const pointed = star.id === hover || star.id === chosen
        const inFigure = lit != null && star.group === lit.group
        // Bigger and steadier than the sky's own stars, and always rayed: these are the ones to press.
        const radius = (2.1 + star.size * 1.5) * grow * (pointed ? 1.3 : 1)
        const alpha = Math.min(1, 0.62 + light.shine * (inFigure ? 0.5 : 0.36) + (pointed ? 0.3 : 0))
        const x = sx(positions[index].x)
        const y = sy(positions[index].y)
        paintStar(c, x, y, radius, alpha, tint(star.region), still ? 0 : light.glint, true)
        if (star.id === chosen) {
          c.globalAlpha = 0.9
          c.strokeStyle = `rgb(${tint(star.region)})`
          c.lineWidth = 1.2
          c.beginPath()
          c.arc(x, y, radius + 9, 0, Math.PI * 2)
          c.stroke()
        }
      })
      c.globalAlpha = 1

      if (gliding) place()
      if (!still || gliding) request = requestAnimationFrame(draw)
    }

    redraw.current = () => {
      if (!request) request = requestAnimationFrame(draw)
    }

    const resize = () => {
      const box = root.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      size.current = { width: box.width, height: box.height }
      const usable = (box.width - FIT_SIDES) / Math.max(box.height - FIT_TOP - FIT_BOTTOM, 120)
      setStretch(Math.round(Math.min(Math.max(usable, 0.7), 2.2) * 10) / 10)
      element.width = Math.round(box.width * ratio)
      element.height = Math.round(box.height * ratio)
      if (!live.current.moved) camera.current = fitted()
      place()
      redraw.current()
    }
    const watcher = new ResizeObserver(resize)
    watcher.observe(root)
    resize()

    // Two fingers or the wheel zoom about the pointer; a mouse wheel does the same.
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const box = root.getBoundingClientRect()
      zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.0022)), event.clientX - box.left, event.clientY - box.top)
    }
    root.addEventListener('wheel', wheel, { passive: false })

    return () => {
      cancelAnimationFrame(request)
      watcher.disconnect()
      root.removeEventListener('wheel', wheel)
      redraw.current = () => undefined
    }
  }, [fitted, place, zoom, empty])

  // A different library, or a genre found: fit it again unless the view has been moved by hand.
  useLayoutEffect(() => {
    if (!moved) camera.current = fitted()
    place()
    redraw.current()
  }, [galaxy, hoverId, selectedId, moved, fitted, place])

  // A selected song that is deleted elsewhere is no longer selected.
  useEffect(() => {
    if (selectedId && !byId.has(selectedId)) setSelectedId(null)
  }, [byId, selectedId])

  // ---- moving the view by dragging the sky
  const drag = useRef<{ x: number; y: number; camera: Camera; far: boolean } | null>(null)
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, aside')) return
    drag.current = { x: event.clientX, y: event.clientY, camera: camera.current, far: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const from = drag.current
    if (!from) return
    const dx = event.clientX - from.x
    const dy = event.clientY - from.y
    if (!from.far && Math.hypot(dx, dy) < 4) return
    from.far = true
    moveCamera({ scale: from.camera.scale, x: from.camera.x + dx, y: from.camera.y + dy })
  }
  const onPointerUp = () => {
    // A press on open sky that went nowhere lets go of the selected song.
    if (drag.current && !drag.current.far) setSelectedId(null)
    drag.current = null
  }

  const queue = async (song: LibrarySong) => {
    await attempt(() => window.utabako.queueSong(song.id, singer))
    onNotice(t('library.queued', { title: song.title }))
  }

  if (empty) {
    return (
      <div className="galaxy">
        <header className="library-head">
          <div className="library-title">
            <h1>{t('nav.galaxy')}</h1>
          </div>
        </header>
        <div className="empty">
          <div className="empty-mark">
            <StarIcon />
          </div>
          <p>{t('galaxy.empty')}</p>
          <p>{t('galaxy.emptyText')}</p>
          <p>
            <button className="primary" onClick={onSongs}>
              {t('nav.find')}
            </button>
          </p>
        </div>
      </div>
    )
  }

  const hovered = hoverId ? byId.get(hoverId) : undefined
  const hoveredStar = hoverId ? galaxy.stars.findIndex((star) => star.id === hoverId) : -1
  const litGroup = galaxy.stars.find((star) => star.id === (hoverId ?? selectedId))?.group

  return (
    <div className="galaxy">
      <header className="library-head">
        <div className="library-title">
          <h1>{t('nav.galaxy')}</h1>
          <span>{songs.length === 1 ? t('library.count.one') : t('library.count.many', { n: songs.length })}</span>
        </div>
        <div className="galaxy-key" aria-hidden="true">
          <span>
            <i className="line" />
            {t('galaxy.key.artist')}
          </span>
          <span>
            <i className="line dotted" />
            {t('galaxy.key.genre')}
          </span>
        </div>
      </header>

      <div
        className="galaxy-sky"
        ref={frame}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={(event) => event.key === 'Escape' && setSelectedId(null)}
      >
        <canvas ref={canvas} />

        {galaxy.regions.map((region, index) => (
          <div key={`region-${region.genre ?? ''}`} className="galaxy-genre" data-region={index} style={{ ['--tint' as string]: tintOf(index) }}>
            <b>{region.genre ?? t('galaxy.unknown')}</b>
            <span>{region.count}</span>
          </div>
        ))}
        {galaxy.groups.map(
          (group, index) =>
            group.artist && (
              <div key={`group-${index}`} className="galaxy-artist" data-group={index} data-lit={litGroup === index || undefined}>
                <span>{group.artist}</span>
              </div>
            ),
        )}

        {galaxy.stars.map((star, index) => {
          const song = byId.get(star.id)
          if (!song) return null
          return (
            <button
              key={star.id}
              className="galaxy-star"
              data-star={index}
              aria-label={song.artist ? `${song.title}, ${song.artist}` : song.title}
              aria-pressed={selectedId === star.id}
              onClick={() => setSelectedId(selectedId === star.id ? null : star.id)}
              onDoubleClick={() => void queue(song)}
              onPointerEnter={() => setHoverId(star.id)}
              onPointerLeave={() => setHoverId((current) => (current === star.id ? null : current))}
              onFocus={() => setHoverId(star.id)}
              onBlur={() => setHoverId((current) => (current === star.id ? null : current))}
            />
          )
        })}

        {hovered && hoveredStar >= 0 && hovered.id !== selectedId && (
          <div className="galaxy-tip" data-star={hoveredStar} role="tooltip">
            <div>
              <b>{hovered.title}</b>
              {hovered.artist && <span>{hovered.artist}</span>}
            </div>
          </div>
        )}

        {selected && (
          <aside className="galaxy-card" aria-label={selected.title}>
            {selected.coverUrl ? <img className="cover" src={selected.coverUrl} alt="" /> : <div className="cover blank">♪</div>}
            <div className="galaxy-card-text">
              <b>{selected.title}</b>
              {selected.artist && <span>{selected.artist}</span>}
              <span className="galaxy-card-sung">
                {selected.genre && <span className="tag">{selected.genre}</span>}
                <span className="length">{formatDuration(selected.duration)}</span>
                {selected.best && (
                  <span className="star-chip">
                    <StarIcon />
                    <b>{selected.best.score.toFixed(3)}</b>
                    <span>{selected.best.singer}</span>
                  </span>
                )}
                {selected.plays === 0 ? t('galaxy.sung.never') : selected.plays === 1 ? t('galaxy.sung.once') : t('galaxy.sung.many', { n: selected.plays })}
              </span>
            </div>
            <div className="galaxy-card-actions">
              <button className="secondary" onClick={() => void queue(selected)}>
                {t('library.queue')}
              </button>
              <button className="primary" onClick={() => onSing(selected.id)}>
                {t('library.sing')}
              </button>
            </div>
            <button className="icon quiet" aria-label={t('common.done')} title={t('common.done')} onClick={() => setSelectedId(null)}>
              <CloseIcon />
            </button>
          </aside>
        )}

        <div className="galaxy-zoom">
          {moved && (
            <button className="secondary" onClick={() => moveCamera(fitted(), false)}>
              {t('galaxy.fit')}
            </button>
          )}
          <button className="icon tool" aria-label={t('galaxy.zoomOut')} title={t('galaxy.zoomOut')} onClick={() => zoom(1 / 1.35)}>
            <i className="minus" />
          </button>
          <button className="icon tool" aria-label={t('galaxy.zoomIn')} title={t('galaxy.zoomIn')} onClick={() => zoom(1.35)}>
            <PlusIcon />
          </button>
        </div>
      </div>
    </div>
  )
}
