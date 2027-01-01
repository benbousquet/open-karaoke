/**
 * The sums behind the queue: its order, what each row says, and the two
 * gestures a row answers to (sliding aside, and being carried up or down).
 */
import type { QueueItem } from '@shared/types'
import { signed } from './format'
import type { Translate } from './words'

/** The queue with one entry moved to a place in the line (kept inside it). */
export function moveItem<T extends { id: string }>(queue: T[], id: string, to: number): T[] {
  const from = queue.findIndex((item) => item.id === id)
  if (from < 0) return queue
  const next = [...queue]
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, queue.length - 1)), 0, item)
  return next
}

/** The small print under a queue entry: who, in which key, and how far along it is. */
export function queueLine(item: QueueItem, t: Translate): string {
  // Held: efficiency mode on the computer, which prepares no songs while one is being sung.
  const status = item.status === 'processing' ? (item.held ? t('heldForSinging') : t('preparing', { pct: Math.round((item.progress?.pct ?? 0) * 100) })) : item.status === 'failed' ? t('failed') : ''
  const keyNote = item.key ? `, ${t('key')} ${signed(item.key)}` : ''
  return item.singer + keyNote + status
}

/** How far a finger must travel before a touch counts as a swipe or a scroll. */
export const SLOP = 10
/** How long a finger must rest on a row before it is picked up, in ms. */
export const HOLD_MS = 320

/**
 * Where a row's face sits while it is slid sideways: `start` plus the
 * finger's travel, except that past either end (closed at 0, fully open at
 * -width) it resists instead of stopping dead.
 */
export function swipeOffset(start: number, dx: number, width: number): number {
  let x = start + dx
  if (x > 0) x *= 0.25
  if (x < -width) x = -width + (x + width) * 0.25
  return x
}

/**
 * Whether a released row ends up open. A quick flick decides it (speed in
 * pixels per ms, negative towards open); otherwise whichever side it is nearer.
 */
export function settlesOpen(speed: number, offset: number, width: number): boolean {
  return speed < -0.35 || (speed <= 0.35 && offset < -width / 2)
}

/** The place in the line a carried row would land, for a finger `dy` from where it picked the row up. */
export function dropIndex(from: number, dy: number, step: number, count: number): number {
  return Math.max(0, Math.min(count - 1, Math.round(from + dy / step)))
}

/** How far the row at `index` steps aside to show where the carried row (from `from`) will land (`to`). */
export function stepAside(index: number, from: number, to: number, step: number): number {
  if (index > from && index <= to) return -step
  if (index < from && index >= to) return step
  return 0
}
