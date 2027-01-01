import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { QueueItem } from '@shared/types'
import { errorText } from '../lib/api'
import { dropIndex, HOLD_MS, queueLine, settlesOpen, SLOP, stepAside, swipeOffset } from '../lib/queue'
import { useRemote } from '../remote'
import { Badge, EmptyState } from './Rows'

/** A touch on a queue row, from finger down to finger up. */
interface Gesture {
  row: HTMLElement
  face: HTMLElement
  pointer: number
  /** Where the finger came down. */
  x: number
  y: number
  /** Not yet decided, sliding the row aside, or carrying it up and down. */
  mode: null | 'swipe' | 'drag'
  /** How wide the options behind the row are, and where the face started (0, or -width if it was open). */
  width: number
  start: number
  lastX: number
  lastAt: number
  /** Sideways speed in pixels per ms, for telling a flick from a slow slide. */
  speed: number
  offset: number
  hold?: number
  /** While carrying: every row of the list, this one's place in it, and the height of one row. */
  rows: HTMLElement[]
  from: number
  to: number
  step: number
}

/**
 * One row per person waiting; used by the Queue screen and by the queue
 * column a tablet shows when held sideways.
 *
 * Two gestures share each row. Sliding sideways drags the row's face aside to
 * uncover its options; holding still for a moment (or grabbing the number at
 * its left) picks the row up so it can be dropped elsewhere in the line. The
 * row tracks the finger one-to-one in both, so while a finger is down the
 * rows are moved directly, not through React.
 */
export function QueueList({ id, screen, tip = false }: { id: string; screen?: string; tip?: boolean }) {
  const { state, t, mine, moveTo, askKey, send, toast } = useRemote()
  const list = useRef<HTMLUListElement>(null)
  const gesture = useRef<Gesture | null>(null)
  // The queue as the computer last gave it, and the queue as drawn. They
  // differ only while a row is being touched or has its options open: news
  // from the computer must not pull a row out from under a finger.
  const latest = useRef(state.queue)
  latest.current = state.queue
  const [shown, setShown] = useState(state.queue)
  // Rows a gesture has moved by hand are thrown away and drawn afresh: a new number here gives every row a new key.
  const [generation, setGeneration] = useState(0)
  const move = useRef(moveTo)
  move.current = moveTo

  const busy = (): boolean => Boolean(gesture.current) || Boolean(list.current?.querySelector('li.q.open'))
  const closeSwipes = (except?: Element | null): void => {
    for (const open of list.current?.querySelectorAll<HTMLElement>('li.q.open') ?? []) {
      if (open === except) continue
      open.classList.remove('open')
      const face = open.querySelector<HTMLElement>('.q-face')
      if (!face) continue
      face.style.transition = 'transform 240ms var(--ease-out)'
      face.style.transform = ''
    }
  }

  useEffect(() => {
    if (!busy()) setShown(state.queue)
  }, [state.queue])

  useEffect(() => {
    /** Draw the latest queue; `afresh` also replaces rows a gesture left moved. */
    const redraw = (afresh: boolean): void => {
      list.current?.classList.remove('sorting')
      setShown(latest.current)
      if (afresh) setGeneration((count) => count + 1)
    }

    const pickUp = (): void => {
      const g = gesture.current
      if (!g || g.mode || !g.row.parentElement) return
      closeSwipes()
      g.mode = 'drag'
      g.rows = [...g.row.parentElement.children].filter((child): child is HTMLElement => child.classList.contains('q'))
      g.from = g.to = g.rows.indexOf(g.row)
      g.step = g.row.getBoundingClientRect().height + parseFloat(getComputedStyle(g.row).marginBottom)
      g.row.classList.add('dragging')
      g.row.parentElement.classList.add('sorting')
      g.face.setPointerCapture?.(g.pointer)
      navigator.vibrate?.(8)
    }

    const onDown = (event: PointerEvent): void => {
      const target = event.target as Element | null
      const face = target?.closest?.<HTMLElement>('.q-face')
      if (!face || !list.current?.contains(face) || !face.parentElement) {
        // A touch anywhere else puts an uncovered row back (its own options aside).
        if (!target?.closest?.('.q-actions')) closeSwipes()
        return
      }
      const row = face.parentElement
      closeSwipes(row)
      const width = row.querySelector<HTMLElement>('.q-actions')?.offsetWidth ?? 0
      gesture.current = {
        row, face, pointer: event.pointerId, x: event.clientX, y: event.clientY, mode: null,
        width, start: row.classList.contains('open') ? -width : 0,
        lastX: event.clientX, lastAt: event.timeStamp, speed: 0, offset: 0,
        rows: [], from: 0, to: 0, step: 0,
      }
      // The number is also the handle: grab it to pick the row up at once.
      if (target?.closest('.grip')) pickUp()
      else gesture.current.hold = window.setTimeout(pickUp, HOLD_MS)
    }

    const onMove = (event: PointerEvent): void => {
      const g = gesture.current
      if (!g || event.pointerId !== g.pointer) return
      const dx = event.clientX - g.x
      const dy = event.clientY - g.y
      if (!g.mode) {
        if (Math.abs(dx) > SLOP && Math.abs(dx) > Math.abs(dy) && g.width) {
          clearTimeout(g.hold)
          g.mode = 'swipe'
          g.face.setPointerCapture?.(g.pointer)
          g.face.style.transition = 'none'
        } else if (Math.abs(dy) > SLOP) {
          clearTimeout(g.hold) // the finger is scrolling the list
          gesture.current = null
          return
        } else return
      }
      if (g.mode === 'swipe') {
        g.offset = swipeOffset(g.start, dx, g.width)
        g.face.style.transform = `translateX(${g.offset}px)`
        const elapsed = event.timeStamp - g.lastAt
        if (elapsed > 0) g.speed = (event.clientX - g.lastX) / elapsed
        g.lastX = event.clientX
        g.lastAt = event.timeStamp
      } else {
        g.row.style.transform = `translateY(${dy}px)`
        const to = dropIndex(g.from, dy, g.step, g.rows.length)
        if (to === g.to) return
        g.to = to
        // The rows in between step aside to show where this one will land.
        g.rows.forEach((other, index) => {
          if (other === g.row) return
          const shift = stepAside(index, g.from, to, g.step)
          other.style.transform = shift ? `translateY(${shift}px)` : ''
        })
      }
    }

    const onRelease = (event: PointerEvent): void => {
      const g = gesture.current
      if (!g || (event.pointerId != null && event.pointerId !== g.pointer)) return
      clearTimeout(g.hold)
      if (g.mode === 'swipe') {
        const open = settlesOpen(g.speed, g.offset, g.width)
        g.face.style.transition = 'transform 260ms var(--ease-out)'
        g.face.style.transform = open ? `translateX(${-g.width}px)` : ''
        g.row.classList.toggle('open', open)
        gesture.current = null
        if (!open) redraw(false)
      } else if (g.mode === 'drag') {
        g.row.style.transition = 'transform 200ms var(--ease-out)'
        g.row.style.transform = `translateY(${(g.to - g.from) * g.step}px)`
        // Let the row settle into its place, then draw the line in its new order.
        window.setTimeout(() => {
          gesture.current = null
          if (g.to !== g.from && g.row.dataset.id) move.current(g.row.dataset.id, g.to)
          redraw(true)
        }, 200)
      } else {
        // A plain tap: close the row if its options were showing.
        if (g.row.classList.contains('open')) closeSwipes()
        gesture.current = null
      }
    }

    // While a row is being carried, the page itself must not scroll.
    const onTouchMove = (event: TouchEvent): void => {
      if (gesture.current?.mode === 'drag') event.preventDefault()
    }

    document.addEventListener('pointerdown', onDown)
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onRelease)
    document.addEventListener('pointercancel', onRelease)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      clearTimeout(gesture.current?.hold)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onRelease)
      document.removeEventListener('pointercancel', onRelease)
      document.removeEventListener('touchmove', onTouchMove)
    }
  }, [])

  const report = (error: unknown): void => toast(errorText(error))

  /** The options for one entry, sitting behind its row until it is swiped aside. */
  const options = (item: QueueItem, index: number): ReactNode => {
    const option = (label: string, kind: string, run: () => void): ReactNode => (
      <button
        className={kind}
        key={label}
        onClick={() => {
          closeSwipes()
          run()
        }}
      >
        {label}
      </button>
    )
    const own = mine.has(item.id)
    return (
      <div className="q-actions">
        {index > 0 && option(t('singNext'), 'next', () => moveTo(item.id, 0))}
        {index < shown.length - 1 && option(t('toEnd'), 'end', () => moveTo(item.id, shown.length - 1))}
        {own &&
          option(t('keyShort'), 'end', () =>
            askKey({ title: item.title, key: item.key ?? 0, confirm: t('save'), done: (chosen) => void send('POST', `queue/${item.id}/key`, { key: chosen }).catch(report) }),
          )}
        {own && option(t('removeShort'), 'remove', () => void send('DELETE', `queue/${item.id}`).catch(report))}
      </div>
    )
  }

  return (
    <ul id={id} ref={list} data-screen={screen}>
      {shown.length === 0 && <EmptyState heading={t('nobody')} detail={t('nobodyHint')} />}
      {shown.map((item, index) => (
        <li className="q" data-id={item.id} key={`${generation}:${item.id}`}>
          {options(item, index)}
          <div className="q-face">
            <div className="grip" aria-label={t('reorder')}>
              {index + 1}
            </div>
            <div className="text">
              <div className="name">{item.title}</div>
              <div className="meta">{queueLine(item, t)}</div>
            </div>
            <Badge name={item.singer} />
          </div>
        </li>
      ))}
      {tip && shown.length > 1 && <p className="note tip">{t('queueTip')}</p>}
    </ul>
  )
}
