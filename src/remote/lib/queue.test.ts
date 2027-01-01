import { describe, expect, it } from 'vitest'
import type { QueueItem } from '@shared/types'
import { dropIndex, moveItem, queueLine, settlesOpen, stepAside, swipeOffset } from './queue'
import { translator } from './words'

const ids = (queue: { id: string }[]): string => queue.map((item) => item.id).join('')
const queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

describe('moving a queue entry', () => {
  it('puts it at the place asked for', () => {
    expect(ids(moveItem(queue, 'c', 0))).toBe('cabd')
    expect(ids(moveItem(queue, 'a', 3))).toBe('bcda')
    expect(ids(moveItem(queue, 'b', 2))).toBe('acbd')
  })

  it('keeps it inside the line', () => {
    expect(ids(moveItem(queue, 'b', 99))).toBe('acdb')
    expect(ids(moveItem(queue, 'b', -5))).toBe('bacd')
  })

  it('leaves the line alone for an entry that is not in it, and never changes the list it was given', () => {
    expect(moveItem(queue, 'zzz', 0)).toBe(queue)
    moveItem(queue, 'd', 0)
    expect(ids(queue)).toBe('abcd')
  })
})

describe('the small print under a queue entry', () => {
  const t = translator({ en: { preparing: ', getting ready {pct}%', heldForSinging: ', waiting for the singing to finish', failed: ', couldn’t be prepared', key: 'Key' } }, 'en')
  const item: QueueItem = { id: 'q', singer: 'Mika', title: 'Lemon', artist: '', thumbnail: null, songId: 's', key: 0, status: 'ready', progress: null, error: null }

  it('is the singer’s name when the song is ready in its own key', () => {
    expect(queueLine(item, t)).toBe('Mika')
  })

  it('adds the key when it has been moved', () => {
    expect(queueLine({ ...item, key: 2 }, t)).toBe('Mika, Key +2')
    expect(queueLine({ ...item, key: -3 }, t)).toBe('Mika, Key -3')
  })

  it('says how far along a song being prepared is, and when one could not be', () => {
    expect(queueLine({ ...item, status: 'processing', progress: { pct: 0.416, stage: '', message: null } }, t)).toBe('Mika, getting ready 42%')
    expect(queueLine({ ...item, status: 'processing' }, t)).toBe('Mika, getting ready 0%')
    expect(queueLine({ ...item, status: 'failed', key: 1 }, t)).toBe('Mika, Key +1, couldn’t be prepared')
  })

  it('says a song is waiting for the singing to finish rather than showing a number that does not move', () => {
    expect(queueLine({ ...item, status: 'processing', held: true, progress: { pct: 0.416, stage: '', message: null } }, t)).toBe('Mika, waiting for the singing to finish')
    // Once it is ready, or has failed, there is nothing left to hold.
    expect(queueLine({ ...item, status: 'ready', held: true }, t)).toBe('Mika')
  })
})

describe('sliding a row aside', () => {
  it('follows the finger between closed and open', () => {
    expect(swipeOffset(0, -80, 200)).toBe(-80)
    expect(swipeOffset(-200, 50, 200)).toBe(-150)
  })

  it('resists past either end instead of stopping dead', () => {
    expect(swipeOffset(0, 40, 200)).toBe(10)
    expect(swipeOffset(0, -240, 200)).toBe(-210)
  })

  it('opens on a quick flick towards open, however short', () => {
    expect(settlesOpen(-0.5, -10, 200)).toBe(true)
  })

  it('closes on a quick flick back, however far it had come', () => {
    expect(settlesOpen(0.5, -190, 200)).toBe(false)
  })

  it('otherwise goes to whichever side is nearer', () => {
    expect(settlesOpen(0, -101, 200)).toBe(true)
    expect(settlesOpen(0, -99, 200)).toBe(false)
  })
})

describe('carrying a row up or down', () => {
  it('lands on the row the finger is nearest', () => {
    expect(dropIndex(1, 0, 70, 5)).toBe(1)
    expect(dropIndex(1, 34, 70, 5)).toBe(1)
    expect(dropIndex(1, 36, 70, 5)).toBe(2)
    expect(dropIndex(3, -150, 70, 5)).toBe(1)
  })

  it('cannot leave the line', () => {
    expect(dropIndex(1, -999, 70, 5)).toBe(0)
    expect(dropIndex(1, 999, 70, 5)).toBe(4)
  })

  it('moves the rows in between one place towards where it came from', () => {
    // Carried down from 1 to 3: rows 2 and 3 step up.
    expect([0, 2, 3, 4].map((index) => stepAside(index, 1, 3, 70))).toEqual([0, -70, -70, 0])
    // Carried up from 3 to 0: rows 0, 1 and 2 step down.
    expect([0, 1, 2, 4].map((index) => stepAside(index, 3, 0, 70))).toEqual([70, 70, 70, 0])
    // Put back where it was: nobody moves.
    expect([0, 1, 3].map((index) => stepAside(index, 2, 2, 70))).toEqual([0, 0, 0])
  })
})
