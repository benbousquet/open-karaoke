import { describe, expect, it } from 'vitest'
import { applyChart, fingerprint, parseChart, textOf, toChart } from './chart'
import type { SongEdit } from './edit'

const song = (): SongEdit => ({
  lines: [
    { start: 10, end: 14, words: [{ t: 10, d: 1, text: 'Look ' }, { t: 11, d: 1, text: 'at ' }, { t: 12, d: 2, text: 'that' }] },
    { start: 20, end: 24, words: [{ t: 20, d: 2, text: '今日' }, { t: 22, d: 2, text: 'は' }], ruby: [{ s: 0, e: 2, r: 'きょう' }] },
  ],
  notes: [
    { t: 10, d: 0.5, p: 60 },
    { t: 11, d: 0.5, p: 62 },
  ],
  span: { start: 5, end: 200 },
})
const ID = 'yKNxeF4KMsY'

describe('a shared chart', () => {
  it('holds none of the words', async () => {
    const written = JSON.stringify(await toChart(song(), ID, 240, true))
    for (const word of ['Look', 'that', '今日', 'は']) expect(written).not.toContain(word)
    // The reading is kana, which is what a chart may carry.
    expect(written).toContain('きょう')
  })

  it('gives back the same song when laid over the same words', async () => {
    const chart = await toChart(song(), ID, 240, true)
    // Someone else's copy: same words, rough timing, no notes worth keeping.
    const rough: SongEdit = { lines: song().lines.map((line) => ({ ...line, start: 0, end: 1, words: [{ t: 0, d: 1, text: line.words.map((word) => word.text).join('') }], ruby: undefined })), notes: [], span: null }
    const result = await applyChart(chart, rough, 240.4)
    expect(result).toEqual({ song: song(), lyrics: true })
  })

  it('is not used on a recording of a different length', async () => {
    const chart = await toChart(song(), ID, 240, true)
    expect(await applyChart(chart, song(), 250)).toEqual({ miss: 'length' })
  })

  it('keeps the song’s own lyrics when the words differ, and still gives it the notes', async () => {
    const chart = await toChart(song(), ID, 240, true)
    const other = song()
    other.lines[0].words[2].text = 'this'
    other.notes = []
    const result = await applyChart(chart, other, 240)
    expect('song' in result && result.lyrics).toBe(false)
    expect('song' in result && result.song.lines).toEqual(other.lines)
    expect('song' in result && result.song.notes).toHaveLength(2)
  })

  it('can share the pitch map alone', async () => {
    const chart = await toChart(song(), ID, 240, false)
    expect(chart.lyrics).toBeNull()
    const result = await applyChart(chart, { ...song(), notes: [] }, 240)
    expect('song' in result && result.lyrics).toBe(false)
    expect('song' in result && result.song.notes).toHaveLength(2)
  })

  it('fingerprints the text, not the timing', async () => {
    const moved = song()
    moved.lines[0].start = 99
    expect(await fingerprint(textOf(moved.lines))).toBe(await fingerprint(textOf(song().lines)))
  })
})

describe('reading a chart from somewhere else', () => {
  it('accepts what toChart writes', async () => {
    const chart = await toChart(song(), ID, 240, true)
    expect(parseChart(JSON.parse(JSON.stringify(chart)))).toEqual(chart)
  })

  it('refuses anything malformed or oversized', async () => {
    const good = JSON.parse(JSON.stringify(await toChart(song(), ID, 240, true)))
    const broken = (change: (chart: any) => void) => {
      const copy = structuredClone(good)
      change(copy)
      return parseChart(copy)
    }
    expect(parseChart(null)).toBeNull()
    expect(parseChart('chart')).toBeNull()
    expect(broken((chart) => (chart.format = 2))).toBeNull()
    expect(broken((chart) => (chart.videoId = '../../etc'))).toBeNull()
    expect(broken((chart) => (chart.audioSeconds = Infinity))).toBeNull()
    expect(broken((chart) => (chart.notes[0][2] = 400))).toBeNull()
    expect(broken((chart) => (chart.notes[0] = [1, 2]))).toBeNull()
    expect(broken((chart) => (chart.span = { start: 9, end: 3 }))).toBeNull()
    expect(broken((chart) => (chart.lyrics.hash = 'nope'))).toBeNull()
    expect(broken((chart) => (chart.lyrics.lines[0].w = []))).toBeNull()
    expect(broken((chart) => (chart.lyrics.lines[0].w[0][2] = -1))).toBeNull()
  })

  it('refuses words smuggled in as readings', async () => {
    const chart = JSON.parse(JSON.stringify(await toChart(song(), ID, 240, true)))
    chart.lyrics.lines[1].r[0][2] = 'these are lyrics'
    expect(parseChart(chart)).toBeNull()
    chart.lyrics.lines[1].r[0][2] = '今日の歌詞'
    expect(parseChart(chart)).toBeNull()
  })
})
