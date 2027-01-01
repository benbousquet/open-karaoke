import { describe, expect, it } from 'vitest'
import { cleanDraft, exportName, formatBytes, historyTotals, listHistory, withoutCover, worthKeeping, type Performance } from './performance'

const sound = { file: 'a.wav', bytes: 2_000_000, seconds: 200, sampleRate: 48000, songStart: 0, outputLatencyMs: 10, delayLearned: true }
const one = (over: Partial<Performance>): Performance => ({ id: 'p1', songId: 's1', title: 'Blue Night', artist: 'The Lamps', singer: 'Mika', at: '2026-12-01T12:00:00.000Z', score: 88.5, mode: 'easy', key: 0, micDelayMs: 80, mic: 'computer', full: true, cover: sound, ...over })

describe('cleanDraft', () => {
  const draft = { songId: 'abc-123', title: ' Blue Night ', artist: 'The Lamps', singer: '', at: '2026-12-01T10:00:00Z', score: 88.12345, mode: 'hard', key: 2.4, micDelayMs: 95.6, mic: 'computer', full: true, cover: { seconds: 200, sampleRate: 44100, songStart: 12.5, outputLatencyMs: 8, delayLearned: true } }

  it('keeps what a performance needs and tidies it', () => {
    expect(cleanDraft(draft)).toEqual({ songId: 'abc-123', title: 'Blue Night', artist: 'The Lamps', singer: 'Guest', at: '2026-12-01T10:00:00.000Z', score: 88.123, mode: 'hard', key: 2, micDelayMs: 96, mic: 'computer', full: true, cover: { seconds: 200, sampleRate: 44100, songStart: 12.5, outputLatencyMs: 8, delayLearned: true } })
  })
  it('refuses a draft that names no song, or a song id that could be a path', () => {
    expect(cleanDraft(null)).toBeNull()
    expect(cleanDraft({ ...draft, songId: '../etc' })).toBeNull()
    expect(cleanDraft({ ...draft, songId: '' })).toBeNull()
  })
  it('keeps no score when scoring was off', () => {
    expect(cleanDraft({ ...draft, mode: 'off' })?.score).toBeNull()
    expect(cleanDraft({ ...draft, mode: 'nonsense' })?.mode).toBe('off')
  })
  it('never keeps a cover for a run sung into a phone', () => {
    expect(cleanDraft({ ...draft, mic: 'phone' })?.cover).toBeNull()
  })
  it('brings numbers into range and dates into order', () => {
    const cleaned = cleanDraft({ ...draft, score: 250, key: 99, micDelayMs: -5, at: 'yesterday' }, new Date('2026-12-31T00:00:00Z'))
    expect(cleaned).toMatchObject({ score: 100, key: 12, micDelayMs: 0, at: '2026-12-31T00:00:00.000Z' })
  })
})

describe('worthKeeping', () => {
  it('drops recordings that are too short or silent', () => {
    expect(worthKeeping(120, 0.3)).toBe(true)
    expect(worthKeeping(2, 0.3)).toBe(false)
    expect(worthKeeping(120, 0.001)).toBe(false)
  })
})

describe('listHistory', () => {
  const all = [
    one({ id: 'old', at: '2026-11-01T10:00:00.000Z' }),
    one({ id: 'new', at: '2026-12-20T10:00:00.000Z', singer: 'José', title: 'Café del Mar', cover: null, mic: 'phone' }),
    one({ id: 'mid', at: '2026-12-05T10:00:00.000Z', singer: 'Ken' }),
  ]
  it('lists the newest first without changing what it was given', () => {
    expect(listHistory(all).map((each) => each.id)).toEqual(['new', 'mid', 'old'])
    expect(all[0].id).toBe('old')
  })
  it('finds by song, artist or singer, ignoring case and accents', () => {
    expect(listHistory(all, { query: 'jose' }).map((each) => each.id)).toEqual(['new'])
    expect(listHistory(all, { query: 'CAFE mar' }).map((each) => each.id)).toEqual(['new'])
    expect(listHistory(all, { query: 'lamps ken' }).map((each) => each.id)).toEqual(['mid'])
    expect(listHistory(all, { query: 'nobody' })).toEqual([])
  })
  it('can show only the ones with a cover', () => {
    expect(listHistory(all, { coversOnly: true }).map((each) => each.id)).toEqual(['mid', 'old'])
  })
  it('adds up what the covers take', () => {
    expect(historyTotals(all)).toEqual({ count: 3, covers: 2, bytes: 4_000_000 })
  })
  it('takes one cover away and leaves the line', () => {
    const after = withoutCover(all, 'mid')
    expect(after.find((each) => each.id === 'mid')?.cover).toBeNull()
    expect(after.find((each) => each.id === 'old')?.cover).toBe(sound)
    expect(after).toHaveLength(3)
  })
})

describe('names and sizes', () => {
  it('says sizes in words', () => {
    expect(formatBytes(0)).toBe('0 MB')
    expect(formatBytes(640_000)).toBe('640 KB')
    expect(formatBytes(12_400_000)).toBe('12.4 MB')
    expect(formatBytes(340_000_000)).toBe('340 MB')
    expect(formatBytes(1_200_000_000)).toBe('1.2 GB')
  })
  it('names a saved file after the singer, the song and the day', () => {
    expect(exportName(one({}), true)).toBe('Mika - Blue Night (cover, 2026-12-01)')
    expect(exportName(one({ title: 'A/B: "C"?' }), false)).toBe('Mika - A B C (vocals, 2026-12-01)')
  })
})
