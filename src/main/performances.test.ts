import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeWav } from '@shared/wav'
import { PerformanceStore } from './performances'

const draft = { songId: 'song1', title: 'Blue Night', artist: 'The Lamps', singer: 'Mika', at: '2026-12-01T10:00:00Z', score: 90, mode: 'easy', key: 1, micDelayMs: 80, mic: 'computer', full: true, cover: { seconds: 999, sampleRate: 1, songStart: 3, outputLatencyMs: 10, delayLearned: true } }
const wav = () => new Uint8Array(encodeWav([new Float32Array(48000 * 2)], 48000))

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'performances-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('PerformanceStore', () => {
  it('keeps a performance and its recording, and finds them again after a restart', async () => {
    const store = new PerformanceStore(dir)
    const kept = await store.add(draft, wav())
    expect(kept.cover).toMatchObject({ file: `${kept.id}.wav`, seconds: 2, sampleRate: 48000, songStart: 3 })
    expect(existsSync(path.join(dir, 'covers', kept.cover!.file))).toBe(true)

    const again = new PerformanceStore(dir)
    expect(again.list()).toEqual([kept])
    expect((await again.coverBytes(kept.id))?.byteLength).toBe(wav().byteLength)
  })

  it('lists the newest first', async () => {
    const store = new PerformanceStore(dir)
    const first = await store.add(draft)
    const second = await store.add({ ...draft, singer: 'Ken' })
    expect(store.list().map((each) => each.id)).toEqual([second.id, first.id])
  })

  it('keeps a phone run without a recording, whatever is handed over with it', async () => {
    const store = new PerformanceStore(dir)
    const kept = await store.add({ ...draft, mic: 'phone' }, wav())
    expect(kept.cover).toBeNull()
    expect(existsSync(path.join(dir, 'covers'))).toBe(false)
  })

  it('stores nothing that is not a sound file', async () => {
    const store = new PerformanceStore(dir)
    const kept = await store.add(draft, new TextEncoder().encode('not sound at all, but long enough to have a header of sorts'))
    expect(kept.cover).toBeNull()
    await expect(store.add({ songId: '../../x' })).rejects.toThrow()
  })

  it('deletes a recording and leaves the performance in the history', async () => {
    const store = new PerformanceStore(dir)
    const kept = await store.add(draft, wav())
    const after = await store.deleteCover(kept.id)
    expect(after[0]).toMatchObject({ id: kept.id, cover: null })
    expect(readdirSync(path.join(dir, 'covers'))).toEqual([])
    expect(await store.coverBytes(kept.id)).toBeNull()
  })

  it('removes a performance and its recording together', async () => {
    const store = new PerformanceStore(dir)
    const kept = await store.add(draft, wav())
    expect(await store.remove(kept.id)).toEqual([])
    expect(readdirSync(path.join(dir, 'covers'))).toEqual([])
    expect(JSON.parse(readFileSync(path.join(dir, 'performances.json'), 'utf8'))).toEqual([])
  })

  it('rewrites a recording as a smaller file when it can, and drops the first one', async () => {
    let done: () => void = () => undefined
    const finished = new Promise<void>((resolve) => (done = resolve))
    const store = new PerformanceStore(dir, async (from, to) => {
      await fs.writeFile(to, 'smaller')
      void from
      setTimeout(done, 30)
    })
    const kept = await store.add(draft, wav())
    await finished
    expect(store.get(kept.id)?.cover).toMatchObject({ file: `${kept.id}.flac`, bytes: 7, seconds: 2 })
    expect(readdirSync(path.join(dir, 'covers'))).toEqual([`${kept.id}.flac`])
  })

  it('keeps the first file when it cannot be made smaller', async () => {
    const store = new PerformanceStore(dir, () => Promise.reject(new Error('no encoder')))
    const kept = await store.add(draft, wav())
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(store.get(kept.id)?.cover?.file).toBe(`${kept.id}.wav`)
    expect(readdirSync(path.join(dir, 'covers'))).toEqual([`${kept.id}.wav`])
  })
})
