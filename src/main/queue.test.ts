import { describe, expect, it } from 'vitest'
import { SingQueue } from './queue'

const song = (songId: string, singer = 'Mika', key = 0) => ({ singer, songId, title: songId, artist: '', thumbnail: null, key })

describe('SingQueue', () => {
  it('keeps order, and names nameless singers', () => {
    const queue = new SingQueue()
    queue.add(song('a'))
    queue.add(song('b', '   '))
    expect(queue.list().map((e) => [e.songId, e.singer])).toEqual([
      ['a', 'Mika'],
      ['b', 'Guest'],
    ])
  })

  it('moves entries within bounds only', () => {
    const queue = new SingQueue()
    const [a, , c] = ['a', 'b', 'c'].map((id) => queue.add(song(id)))
    queue.move(c.id, -1)
    queue.move(a.id, -1) // already first: no change
    expect(queue.list().map((e) => e.songId)).toEqual(['a', 'c', 'b'])
  })

  it('places an entry anywhere in the line, clamped to its ends', () => {
    const queue = new SingQueue()
    const [a, b, c] = ['a', 'b', 'c'].map((id) => queue.add(song(id)))
    queue.moveTo(c.id, 0)
    expect(queue.list().map((e) => e.songId)).toEqual(['c', 'a', 'b'])
    queue.moveTo(c.id, 99)
    expect(queue.list().map((e) => e.songId)).toEqual(['a', 'b', 'c'])
    queue.moveTo(b.id, 1.5) // not a place in line: ignored
    queue.moveTo('nobody', 0)
    expect(queue.list().map((e) => e.songId)).toEqual(['a', 'b', 'c'])
    expect(a.id).not.toBe(b.id)
  })

  it('keeps a key per entry and lets it change while waiting or singing', () => {
    const queue = new SingQueue()
    const mika = queue.add(song('a', 'Mika', 2))
    const ren = queue.add(song('a', 'Ren'))
    expect(queue.list().map((e) => e.key)).toEqual([2, 0])
    expect(queue.setKey(ren.id, -3)?.key).toBe(-3)
    expect(queue.setKey(ren.id, 9)).toBeUndefined() // out of range
    expect(queue.setKey(ren.id, 1.5)).toBeUndefined()
    queue.next(() => true)
    expect(queue.setKey(mika.id, 4)?.key).toBe(4) // the one being sung
    expect(queue.nowPlaying?.key).toBe(4)
  })

  it('skips songs that are still processing when picking the next one', () => {
    const queue = new SingQueue()
    queue.add(song('slow'))
    queue.add(song('ready'))
    const next = queue.next((id) => id === 'ready')
    expect(next?.songId).toBe('ready')
    expect(queue.nowPlaying?.songId).toBe('ready')
    expect(queue.list().map((e) => e.songId)).toEqual(['slow'])
  })

  it('has nothing to play when nothing is ready', () => {
    const queue = new SingQueue()
    queue.add(song('slow'))
    expect(queue.next(() => false)).toBeNull()
    expect(queue.list()).toHaveLength(1)
  })

  it('tells its listener about every change', () => {
    let changes = 0
    const queue = new SingQueue(() => changes++)
    const entry = queue.add(song('a'))
    queue.remove(entry.id)
    queue.finish()
    expect(changes).toBe(3)
  })
})
