import { buildPages, pageAt, type Page } from '@shared/pages'
import { magnetise, NOTE_HIT_SHARE, type ScoreKeeper } from '@shared/scoring'
import { TECHNIQUE_ART } from '@shared/techniqueArt'
import type { TechniqueEvent } from '@shared/techniques'
import type { NoteMark } from '@shared/practice'
import type { Melody } from '@shared/types'

export interface TrailPoint {
  time: number
  midi: number
  /** Credit the scorer gave this moment, or -1 if no note was sounding. */
  credit: number
  /** Which microphone this came from, counting from 0. */
  voice: number
}

/** What Practice adds to the picture. The singing screen passes none of it. */
export interface LaneExtra {
  /** The part being practised: it is bracketed, and bars outside it are dimmed. */
  range?: { start: number; end: number }
  /** What became of each note in the last attempt: drawn on the bars as arrows (sharp, flat), a dashed outline (not sung) and ticks (early, late). */
  marks?: NoteMark[]
  /** Looking back at a finished attempt: the whole of the voice's line is shown, not just what is left of the cursor. */
  review?: boolean
  /** Leave the cursor out (a still picture). */
  still?: boolean
}

const MISS = '#ff8fa3'
const TICK = '#9fe8ff'

/** One colour per microphone, so people singing together can tell their lines apart. */
const VOICE_COLORS = ['#53e0ff', '#ff7ab0', '#ffd66b', '#8ee07f', '#a7ccfa', '#ff9a3d']

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  size: number
}

const GOLD = '#ffcf3a'
const GOLD_LIGHT = '#fff0b0'
const CYAN = '#53e0ff'
const SIDE_PADDING = 22
const FLIP_MS = 220
/** Readings of a voice further apart than this are not joined: the singer stopped in between. */
const TRAIL_GAP_SECONDS = 0.12
/** Nor are readings more than this many semitones apart: that is a leap, not a slide. */
const TRAIL_JUMP_ROWS = 2.5
/** How long a technique badge takes to pop in. */
const POP_MS = 460
/** How much decoration the map is drawn with (efficiency mode leaves the glows and sparks out: see `effectsFor`). */
export interface LaneLook {
  glow: boolean
  sparks: boolean
  /** The most canvas pixels per screen pixel. */
  pixelRatio: number
}
const FULL_LOOK: LaneLook = { glow: true, sparks: true, pixelRatio: Infinity }

const GLYPHS = Object.fromEntries(Object.entries(TECHNIQUE_ART).map(([kind, art]) => [kind, new Path2D(art.path)])) as Record<string, Path2D>

/**
 * The pitch panel: one phrase of the melody per page.
 *
 * Bars stay put while a cursor sweeps across them, left to right. When the
 * last bar on a page is done the panel turns to the next page, which then
 * waits with the cursor parked at its left edge. Bars fill with gold from
 * the left by the share of them the singer earned.
 */
export class PitchLane {
  private readonly context: CanvasRenderingContext2D
  private readonly pages: Page[]
  private width = 0
  private height = 0
  private shown = -1
  private flippedAt = 0
  private low = 48
  private high = 72
  private sparks: Spark[] = []
  private lastFrame = performance.now()
  /** When each technique badge first appeared on screen, for its pop-in. */
  private readonly born = new WeakMap<TechniqueEvent, number>()

  /**
   * @param lines the lyric lines: a page turns only between two of them, so the
   *              bars for a line being sung are never split over two pages
   */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly melody: Melody,
    lines: { start: number }[] = [],
    private readonly look: LaneLook = FULL_LOOK,
  ) {
    this.context = canvas.getContext('2d')!
    this.pages = buildPages(melody.notes, lines)
    this.resize()
  }

  /** The notes have moved (a key change): work out this page's height range again. */
  rekey(): void {
    this.shown = -1
  }

  resize(): void {
    const ratio = Math.min(window.devicePixelRatio || 1, this.look.pixelRatio)
    this.width = this.canvas.clientWidth
    this.height = this.canvas.clientHeight
    this.canvas.width = Math.round(this.width * ratio)
    this.canvas.height = Math.round(this.height * ratio)
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0)
  }

  /** Fit the vertical scale to the notes on this page, with room to breathe. */
  private turnTo(index: number): void {
    this.shown = index
    this.flippedAt = performance.now()
    this.sparks = []
    const page = this.pages[index]
    if (!page) return
    let low = Infinity
    let high = -Infinity
    for (let i = page.first; i <= page.last; i++) {
      low = Math.min(low, this.melody.notes[i].p)
      high = Math.max(high, this.melody.notes[i].p)
    }
    const middle = (low + high) / 2
    const half = Math.max((high - low) / 2 + 2.5, 7)
    this.low = middle - half
    this.high = middle + half
  }

  private x(time: number, page: Page): number {
    const inner = this.width - SIDE_PADDING * 2
    return SIDE_PADDING + ((time - page.start) / (page.end - page.start)) * inner
  }

  private y(midi: number): number {
    const clamped = Math.min(Math.max(midi, this.low + 0.5), this.high - 0.5)
    return this.height - ((clamped - this.low) / (this.high - this.low)) * this.height
  }

  /** The pitch of the bar on this page nearest to `time`. */
  private targetNear(time: number, page: Page): number {
    const { notes } = this.melody
    let best = (this.low + this.high) / 2
    let bestGap = Infinity
    for (let i = page.first; i <= page.last; i++) {
      const gap = time < notes[i].t ? notes[i].t - time : Math.max(time - (notes[i].t + notes[i].d), 0)
      if (gap < bestGap) {
        bestGap = gap
        best = notes[i].p
      }
    }
    return best
  }

  private star(x: number, y: number, size: number): void {
    const c = this.context
    c.beginPath()
    for (let point = 0; point < 8; point++) {
      const radius = point % 2 === 0 ? size : size * 0.32
      const angle = (Math.PI / 4) * point - Math.PI / 2
      c.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius)
    }
    c.closePath()
    c.fill()
  }

  /**
   * A medal for each technique sung on this page, pinned by a short stem to
   * the bar it happened on.
   *
   * A new medal arrives with a burst of rays and a ring, and drops in from
   * large with a little bounce. The medal carries the technique's icon and
   * nothing else: its name is on the counter at the top of the screen.
   * A held long tone also gets a glint running along its bar.
   */
  private drawBadges(events: TechniqueEvent[], page: Page, barHeight: number, frameNow: number): void {
    const c = this.context
    const RADIUS = 12
    const taken: { x: number; y: number }[] = []
    for (const event of events) {
      if (event.note < page.first || event.note > page.last) continue
      const note = this.melody.notes[event.note]
      const art = TECHNIQUE_ART[event.kind]
      if (!this.born.has(event)) this.born.set(event, frameNow)
      const age = frameNow - this.born.get(event)!
      const barY = this.y(note.p)

      const x = Math.min(Math.max(this.x(event.time, page), SIDE_PADDING + RADIUS + 2), this.width - SIDE_PADDING - RADIUS - 2)
      // Above the bar when there is room, below it otherwise; stack if the spot is taken.
      const above = barY - barHeight / 2 - RADIUS - 9 > RADIUS + 2
      let y = above ? barY - barHeight / 2 - RADIUS - 9 : barY + barHeight / 2 + RADIUS + 9
      while (taken.some((spot) => Math.abs(spot.x - x) < RADIUS * 2 + 3 && Math.abs(spot.y - y) < RADIUS * 2 + 3)) y += above ? -(RADIUS * 2 + 3) : RADIUS * 2 + 3
      y = Math.min(Math.max(y, RADIUS + 2), this.height - RADIUS - 2)
      taken.push({ x, y })

      const pop = Math.min(age / POP_MS, 1)
      // Drops in from large and overshoots slightly before settling.
      const settle = 1 - pop
      const scale = 1 + 1.5 * settle ** 3 - 0.12 * Math.sin(pop * Math.PI) * (pop > 0.5 ? 1 : 0)

      if (event.kind === 'longTone' && age < 700) {
        // A glint travelling along the bar that was held.
        const left = this.x(note.t, page)
        const length = this.x(note.t + note.d, page) - left
        const at = left + length * (age / 700)
        const glint = c.createLinearGradient(at - 26, 0, at + 26, 0)
        glint.addColorStop(0, 'rgba(255,255,255,0)')
        glint.addColorStop(0.5, 'rgba(255,255,255,0.95)')
        glint.addColorStop(1, 'rgba(255,255,255,0)')
        c.fillStyle = glint
        c.fillRect(Math.max(at - 26, left), barY - barHeight / 2, Math.min(52, left + length - Math.max(at - 26, left)), barHeight)
      }

      // The stem joining the medal to its bar.
      c.strokeStyle = art.color
      c.globalAlpha = 0.7 * pop
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(x, y + (above ? RADIUS : -RADIUS))
      c.lineTo(x, barY + (above ? -barHeight / 2 : barHeight / 2))
      c.stroke()
      c.globalAlpha = 1

      if (pop < 1 && this.look.sparks) {
        // Rays and a ring flying outward.
        c.save()
        c.translate(x, y)
        c.strokeStyle = art.color
        c.lineCap = 'round'
        c.globalAlpha = settle
        c.lineWidth = 2.2
        for (let ray = 0; ray < 10; ray++) {
          const angle = (Math.PI * 2 * ray) / 10 + 0.3
          const from = RADIUS + 3 + pop * 16
          const to = from + 9 * settle + 2
          c.beginPath()
          c.moveTo(Math.cos(angle) * from, Math.sin(angle) * from)
          c.lineTo(Math.cos(angle) * to, Math.sin(angle) * to)
          c.stroke()
        }
        c.lineWidth = 2
        c.beginPath()
        c.arc(0, 0, RADIUS + pop * 30, 0, Math.PI * 2)
        c.stroke()
        c.restore()
        c.globalAlpha = 1
      }

      c.save()
      c.translate(x, y)
      c.scale(scale, scale)
      // The medal: a coloured disc lit from above, with a pale rim and a soft glow.
      c.shadowColor = art.color
      c.shadowBlur = this.look.glow ? (pop < 1 ? 22 : 10) : 0
      const face = c.createLinearGradient(0, -RADIUS, 0, RADIUS)
      face.addColorStop(0, '#ffffff')
      face.addColorStop(0.28, art.color)
      face.addColorStop(1, art.color)
      c.fillStyle = face
      c.beginPath()
      c.arc(0, 0, RADIUS, 0, Math.PI * 2)
      c.fill()
      c.shadowBlur = 0
      c.fillStyle = 'rgba(0,0,0,0.16)' // shade the lower half a little
      c.beginPath()
      c.arc(0, 0, RADIUS, 0.15, Math.PI - 0.15)
      c.fill()
      c.strokeStyle = 'rgba(255,255,255,0.9)'
      c.lineWidth = 1.4
      c.beginPath()
      c.arc(0, 0, RADIUS - 0.7, 0, Math.PI * 2)
      c.stroke()
      // The glyph, dark and crisp on the disc.
      c.translate(-8.5, -8.5)
      c.scale(0.85, 0.85)
      c.strokeStyle = '#131516'
      c.lineWidth = 2.5
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.stroke(GLYPHS[event.kind])
      c.restore()

    }
  }

  /** Practice's marks for the notes on this page: see `LaneExtra.marks`. */
  private drawMarks(marks: NoteMark[], page: Page, barHeight: number): void {
    const c = this.context
    for (const mark of marks) {
      if (mark.note < page.first || mark.note > page.last) continue
      const note = this.melody.notes[mark.note]
      const left = this.x(note.t, page)
      const length = Math.max(this.x(note.t + note.d, page) - left - 2, 5)
      const middle = this.y(note.p)
      const top = middle - barHeight / 2
      if (mark.verdict === 'missed') {
        c.strokeStyle = MISS
        c.lineWidth = 1.5
        c.setLineDash([4, 3])
        c.beginPath()
        c.roundRect(left - 1, top - 1, length + 2, barHeight + 2, 5)
        c.stroke()
        c.setLineDash([])
      } else if (mark.verdict === 'sharp' || mark.verdict === 'flat') {
        // An arrow on the side the voice was on: above the bar for sharp, below it for flat.
        const up = mark.verdict === 'sharp'
        const x = left + length / 2
        const tip = up ? top - 11 : top + barHeight + 11
        const base = up ? top - 4 : top + barHeight + 4
        c.fillStyle = MISS
        c.beginPath()
        c.moveTo(x, tip)
        c.lineTo(x - 5.5, base)
        c.lineTo(x + 5.5, base)
        c.closePath()
        c.fill()
      }
      if (mark.timing) {
        // A tick at the bar's start, leaning the way the voice came in: before it (early) or after it (late).
        const early = mark.timing === 'early'
        const x = early ? left - 4 : left + 4
        c.strokeStyle = TICK
        c.lineWidth = 2
        c.lineCap = 'round'
        c.lineJoin = 'round'
        c.beginPath()
        c.moveTo(x + (early ? 4 : -4), top - 6)
        c.lineTo(x + (early ? -1 : 1), middle)
        c.lineTo(x + (early ? 4 : -4), top + barHeight + 6)
        c.stroke()
      }
    }
  }

  draw(now: number, keeper: Pick<ScoreKeeper, 'share' | 'mode'>, trail: TrailPoint[], voices: (number | null)[], vibrato: boolean, events: TechniqueEvent[] = [], extra: LaneExtra = {}): void {
    const { context: c, width, height } = this
    const frameNow = performance.now()
    const dt = Math.min((frameNow - this.lastFrame) / 1000, 0.1)
    this.lastFrame = frameNow
    c.clearRect(0, 0, width, height)

    const index = this.pages.length ? pageAt(this.pages, now) : -1
    if (index !== this.shown) this.turnTo(index)
    const page = this.pages[index]
    if (!page) return

    // A new page slides in over a fifth of a second.
    const flip = Math.min((frameNow - this.flippedAt) / FLIP_MS, 1)
    const eased = 1 - (1 - flip) ** 3
    c.save()
    c.globalAlpha = eased
    c.translate((1 - eased) * 26, 0)

    // One faint line per semitone: the "staff" the bars sit on.
    const rowHeight = height / (this.high - this.low)
    c.lineWidth = 1
    for (let midi = Math.ceil(this.low); midi <= this.high; midi++) {
      c.strokeStyle = midi % 12 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.055)'
      c.beginPath()
      c.moveTo(SIDE_PADDING, Math.round(this.y(midi)) + 0.5)
      c.lineTo(width - SIDE_PADDING, Math.round(this.y(midi)) + 0.5)
      c.stroke()
    }

    const barHeight = Math.min(Math.max(rowHeight * 0.82, 8), 17)
    const { range, review = false } = extra
    if (range && range.end > page.start && range.start < page.end) {
      // The part being practised: a faint band with a line at each end that falls on this page.
      const from = Math.max(this.x(range.start, page), 0)
      const to = Math.min(this.x(range.end, page), width)
      c.fillStyle = 'rgba(114, 177, 248, 0.09)'
      c.fillRect(from, 0, to - from, height)
      c.fillStyle = 'rgba(159, 232, 255, 0.5)'
      if (range.start >= page.start) c.fillRect(from, 0, 1.5, height)
      if (range.end <= page.end) c.fillRect(to - 1.5, 0, 1.5, height)
    }
    const cursorX = Math.min(Math.max(this.x(now, page), SIDE_PADDING), width - SIDE_PADDING)
    let earning: { y: number } | null = null

    for (let i = page.first; i <= page.last; i++) {
      const note = this.melody.notes[i]
      const left = this.x(note.t, page)
      const length = Math.max(this.x(note.t + note.d, page) - left - 2, 5)
      const top = this.y(note.p) - barHeight / 2
      const share = keeper.share(i)
      const sounding = !review && note.t <= now && now < note.t + note.d
      const done = review || note.t + note.d <= now
      // Bars outside the part being practised stand back.
      const outside = range != null && (note.t >= range.end || note.t + note.d <= range.start - 0.2)
      c.globalAlpha = eased * (outside ? 0.3 : 1)

      c.beginPath()
      c.roundRect(left, top, length, barHeight, 4)
      // Bars still to come are pale lavender; ones that were missed sink back into the panel.
      c.fillStyle = done && share < NOTE_HIT_SHARE ? 'rgba(143,172,202,0.2)' : sounding ? 'rgba(222,237,253,0.5)' : 'rgba(199,225,252,0.34)'
      c.fill()

      if (share > 0) {
        const fill = c.createLinearGradient(0, top, 0, top + barHeight)
        fill.addColorStop(0, GOLD_LIGHT)
        fill.addColorStop(0.45, GOLD)
        fill.addColorStop(1, '#f59a00')
        c.save()
        c.beginPath()
        c.roundRect(left, top, length, barHeight, 4)
        c.clip()
        c.fillStyle = fill
        c.fillRect(left, top, length * share, barHeight)
        c.restore()
        if (done && share >= NOTE_HIT_SHARE) {
          c.fillStyle = GOLD_LIGHT
          this.star(left + length + 1, top - 3, 6)
        }
      }
      if (sounding) {
        // The bar being sung now is ringed, with a soft halo.
        c.strokeStyle = '#fff'
        c.lineWidth = 2
        c.shadowColor = 'rgba(179, 214, 251, 0.9)'
        c.shadowBlur = this.look.glow ? 12 : 0
        c.beginPath()
        c.roundRect(left - 1, top - 1, length + 2, barHeight + 2, 5)
        c.stroke()
        c.shadowBlur = 0
        earning = { y: top + barHeight / 2 }
      }
    }
    c.globalAlpha = eased

    // The singer's voice across this page: one line per voice, drawn piece by
    // piece so that each piece can be bright where it was on the note and
    // faint where it was not. A breath, or a jump of pitch, starts a new line.
    const previous = new Map<number, { x: number; y: number; time: number }>()
    c.lineCap = 'round'
    c.lineJoin = 'round'
    for (const point of trail) {
      if (point.time < page.start || (review ? point.time > page.end : point.time > now)) continue
      const target = this.targetNear(point.time, page)
      const x = this.x(point.time, page)
      const y = this.y(magnetise(point.midi, target, keeper.mode))
      const on = point.credit >= 0.5
      const colour = on || point.voice > 0 ? VOICE_COLORS[point.voice % VOICE_COLORS.length] : '#ffffff'
      const before = previous.get(point.voice)
      c.globalAlpha = on ? 1 : 0.32
      if (before && point.time - before.time < TRAIL_GAP_SECONDS && Math.abs(y - before.y) < rowHeight * TRAIL_JUMP_ROWS) {
        c.strokeStyle = colour
        c.lineWidth = on ? 3.2 : 1.8
        c.beginPath()
        c.moveTo(before.x, before.y)
        c.lineTo(x, y)
        c.stroke()
      } else {
        // The first reading of a run has nothing to join to: a dot marks where it began.
        c.fillStyle = colour
        c.beginPath()
        c.arc(x, y, on ? 1.6 : 1.1, 0, Math.PI * 2)
        c.fill()
      }
      previous.set(point.voice, { x, y, time: point.time })
    }
    c.globalAlpha = 1
    this.drawBadges(events, page, barHeight, frameNow)
    if (extra.marks) this.drawMarks(extra.marks, page, barHeight)
    c.restore()
    if (extra.still) return

    // The cursor, and on it the pitch being sung.
    const beam = c.createLinearGradient(0, 0, 0, height)
    beam.addColorStop(0, 'rgba(83,224,255,0)')
    beam.addColorStop(0.5, 'rgba(83,224,255,0.95)')
    beam.addColorStop(1, 'rgba(83,224,255,0)')
    c.fillStyle = beam
    c.fillRect(cursorX - 1.5, 0, 3, height)

    voices.forEach((sungNow, voice) => {
      if (sungNow == null) return
      const y = this.y(magnetise(sungNow, this.targetNear(now, page), keeper.mode))
      c.fillStyle = voice === 0 ? '#fff' : VOICE_COLORS[voice % VOICE_COLORS.length]
      c.shadowColor = VOICE_COLORS[voice % VOICE_COLORS.length]
      c.shadowBlur = this.look.glow ? 16 : 0
      c.beginPath()
      c.moveTo(cursorX - 13, y - 7)
      c.lineTo(cursorX, y)
      c.lineTo(cursorX - 13, y + 7)
      c.closePath()
      c.fill()
      c.shadowBlur = 0

      if (vibrato && voice === 0) {
        // A small wave above the marker while vibrato is being heard.
        c.strokeStyle = GOLD_LIGHT
        c.lineWidth = 2.5
        c.beginPath()
        for (let step = 0; step <= 24; step++) {
          const wx = cursorX - 30 + step * 1.6
          const wy = y - 20 + Math.sin(step / 2 + frameNow / 60) * 3.5
          if (step === 0) c.moveTo(wx, wy)
          else c.lineTo(wx, wy)
        }
        c.stroke()
      }

      const last = trail[trail.length - 1]
      if (this.look.sparks && voice === 0 && earning && !extra.marks && last && last.credit >= 0.5 && this.sparks.length < 90 && Math.random() < 0.55) {
        this.sparks.push({
          x: cursorX,
          y: earning.y,
          vx: -40 - Math.random() * 90,
          vy: (Math.random() - 0.5) * 150,
          life: 1,
          size: 3 + Math.random() * 4.5,
        })
      }
    })

    // Sparks fly off the bar while the singer is on it.
    c.fillStyle = GOLD_LIGHT
    this.sparks = this.sparks.filter((spark) => spark.life > 0)
    for (const spark of this.sparks) {
      spark.x += spark.vx * dt
      spark.y += spark.vy * dt
      spark.life -= dt * 1.9
      c.globalAlpha = Math.max(spark.life, 0)
      this.star(spark.x, spark.y, spark.size * Math.max(spark.life, 0.2))
    }
    c.globalAlpha = 1
  }
}
