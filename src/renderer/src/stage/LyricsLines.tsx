import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { buildAtoms, type Atom } from '@shared/atoms'
import type { LyricLine } from '@shared/types'

/** The two things this says in words. Passed in, so that the page a watch party's viewers open can use its own. */
export interface LyricsLabels {
  /** For a song with no lyrics. */
  none: string
  /** Before the seconds left of a long break. */
  interlude: string
}

export interface LyricsHandle {
  /** Call every frame with the song position. */
  update(time: number): void
}

/** A line is "coming up after a break" if this long passes with no singing before it. */
const BREAK_SECONDS = 4
const COUNT_IN_SECONDS = 3
/** Breaks at least this long get the interlude countdown and a cleared screen. */
const INTERLUDE_SECONDS = 9
/** How long before a line starts it appears after an interlude. */
const PREVIEW_SECONDS = 5

interface WordRef {
  element: HTMLElement
  start: number
  duration: number
  /** The share of it last written to the page; -1 before the first. */
  shown: number
}

/** Index of the line being sung at `time`, or the next one if between lines. */
export function currentLine(lines: LyricLine[], time: number): number {
  let index = 0
  while (index < lines.length && lines[index].end <= time - 0.25) index++
  return index
}

/** Furigana is drawn at this fraction of the lyric size. Keep in step with `.rt` in styles.css. */
const RUBY_SCALE = 0.42

/**
 * Extra room either side of a piece whose furigana is wider than its kanji
 * (one kanji can carry four or five kana), so readings never collide.
 */
function rubyPadding(atom: Atom): string | undefined {
  if (!atom.ruby) return undefined
  const spare = Array.from(atom.ruby).length * RUBY_SCALE - Array.from(atom.text).length
  return spare > 0 ? `${(spare / 2 + 0.04).toFixed(3)}em` : undefined
}

/**
 * One line of lyrics. A line that has been sung and is making way for the next
 * is drawn once more as `leaving`: fully coloured, lifting away as it fades.
 */
function Line({ line, leaving, onGone }: { line: LyricLine | undefined; leaving?: boolean; onGone?: () => void }) {
  if (!line) return null
  return (
    <div className={leaving ? 'lyric-line leaving' : 'lyric-line'} onAnimationEnd={leaving ? onGone : undefined} style={leaving ? { ['--sung' as string]: 1 } : undefined}>
      {buildAtoms(line).map((atom, index) => (
        <span
          key={index}
          className="word"
          data-text={atom.text}
          data-start={atom.t}
          data-duration={atom.d}
          style={{ paddingInline: rubyPadding(atom) }}
        >
          {atom.text}
          {atom.ruby && (
            <span className="rt" data-text={atom.ruby}>
              {atom.ruby}
            </span>
          )}
        </span>
      ))}
    </div>
  )
}

/**
 * Two rows of lyrics that fill with colour as they are sung.
 *
 * The rows take turns, upper-left then lower-right: while one is being sung
 * the other already shows what comes next, so the singer can read ahead.
 * Each line is shrunk if needed so it always fits on a single row.
 *
 * React only re-renders when the line changes. The colour sweep itself is
 * set straight on the DOM each frame, which is far cheaper at 60 fps.
 */
export const LyricsLines = forwardRef<LyricsHandle, { lines: LyricLine[]; labels: LyricsLabels }>(function LyricsLines({ lines, labels }, ref) {
  const [index, setIndex] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  const countIn = useRef<HTMLDivElement>(null)
  const interlude = useRef<HTMLDivElement>(null)
  const interludeSeconds = useRef<HTMLSpanElement>(null)
  const words = useRef<WordRef[]>([])
  const shown = useRef(0)
  // Lines that have just been sung, each still fading out of the row it was in.
  const [leaving, setLeaving] = useState<{ row: number; line: number }[]>([])
  const before = useRef(0)

  useLayoutEffect(() => {
    shown.current = index
    const root = container.current
    if (!root) return
    const fit = () => {
      for (const line of root.querySelectorAll<HTMLElement>('.lyric-line')) {
        line.style.fontSize = ''
        const row = line.parentElement
        if (!row) continue
        const style = getComputedStyle(row)
        const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 8
        if (room > 0 && line.scrollWidth > room) line.style.fontSize = `${room / line.scrollWidth}em`
      }
    }
    fit()
    words.current = [...root.querySelectorAll<HTMLElement>('.word')].map((element) => ({
      element,
      start: Number(element.dataset.start),
      duration: Number(element.dataset.duration),
      shown: -1,
    }))
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [index, lines, leaving])

  // When the song moves on by one line, the line just sung does not simply
  // vanish: it is kept a moment in the row it was in, and lifts away.
  useLayoutEffect(() => {
    const sung = before.current
    before.current = index
    // A jump (restart, or the very start) is not a line being finished.
    setLeaving(index === sung + 1 && sung < lines.length ? [{ row: sung % 2, line: sung }] : [])
  }, [index, lines])

  useImperativeHandle(
    ref,
    () => ({
      update(time: number) {
        const next = currentLine(lines, time)
        if (next !== shown.current) {
          shown.current = next
          setIndex(next)
        }
        for (const word of words.current) {
          const progress = word.duration > 0 ? (time - word.start) / word.duration : time >= word.start ? 1 : 0
          // Most words on screen are wholly sung or not yet begun: only the one being sung has anything new to say.
          const sung = Math.min(Math.max(progress, 0), 1)
          if (sung === word.shown) continue
          word.shown = sung
          word.element.style.setProperty('--sung', String(sung))
        }

        const line = lines[next]
        const wait = line ? line.start - time : -1
        const gap = line ? line.start - (next === 0 ? 0 : lines[next - 1].end) : 0

        if (countIn.current) {
          const counting = line != null && (next === 0 || gap >= BREAK_SECONDS) && wait > 0 && wait <= COUNT_IN_SECONDS
          countIn.current.hidden = !counting
          if (counting) {
            countIn.current.dataset.count = String(Math.ceil(wait))
            countIn.current.dataset.row = String(next % 2)
          }
        }
        // During a long break the screen clears and counts down, then the
        // next lines appear a few seconds before they start.
        const resting = line != null && gap >= INTERLUDE_SECONDS && wait > PREVIEW_SECONDS
        if (container.current) container.current.dataset.resting = String(resting || !line)
        if (interlude.current) {
          const show = resting && next > 0
          interlude.current.hidden = !show
          if (show && interludeSeconds.current) interludeSeconds.current.textContent = String(Math.ceil(wait - PREVIEW_SECONDS))
        }
      },
    }),
    [lines],
  )

  if (lines.length === 0) {
    return <div className="lyrics none">{labels.none}</div>
  }

  // The current line stays in its row; the other row shows the line after it.
  const rows = index % 2 === 0 ? [index, index + 1] : [index + 1, index]
  const hasRuby = lines.some((line) => line.ruby?.length)
  return (
    <div className={hasRuby ? 'lyrics has-ruby' : 'lyrics'} ref={container} data-resting="true">
      <div className="interlude" ref={interlude} hidden>
        {labels.interlude} <span ref={interludeSeconds} />
      </div>
      <div className="count-in" ref={countIn} hidden>
        <i />
        <i />
        <i />
      </div>
      {rows.map((lineIndex, row) => (
        <div key={row} className={`lyric-row row-${row} ${lineIndex === index ? 'current' : 'waiting'}`}>
          <Line key={lineIndex} line={lines[lineIndex]} />
          {leaving
            .filter((gone) => gone.row === row && gone.line !== lineIndex)
            .map((gone) => (
              <Line key={`gone-${gone.line}`} line={lines[gone.line]} leaving onGone={() => setLeaving((still) => still.filter((other) => other !== gone))} />
            ))}
        </div>
      ))}
    </div>
  )
})
