import { describe, expect, it } from 'vitest'
import { toChart, type SharedChart } from './chart'
import { acceptChart, isChartId, metaOf, shareBar, sharesLyrics, summarize, withMeta } from './chartShare'
import type { SongEdit } from './edit'

const song: SongEdit = {
  lines: [
    { start: 1, end: 4, words: [{ t: 1, d: 1, text: 'secret ' }, { t: 2, d: 2, text: 'words' }] },
    { start: 5, end: 8, words: [{ t: 5, d: 3, text: 'more' }] },
  ],
  notes: Array.from({ length: 12 }, (_, index) => ({ t: 1 + index * 0.5, d: 0.4, p: 60 + (index % 5) })),
  span: { start: 0.5, end: 9 },
}
const chartOf = (withLyrics = true) => toChart(song, 'dQw4w9WgXcQ', 10, withLyrics)
const id = '3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b'

describe('accepting a chart', () => {
  it('takes a real one, rebuilt from its checked pieces', async () => {
    const sent = { ...(await chartOf()), words: 'smuggled lyrics', extra: { audio: 'AAAA' } }
    const result = acceptChart(sent)
    expect('chart' in result).toBe(true)
    const stored = JSON.stringify((result as { chart: SharedChart }).chart)
    // Nothing but the chart's own fields survives, and no word of the song is in it.
    expect(stored).not.toContain('smuggled')
    expect(stored).not.toContain('AAAA')
    expect(stored).not.toContain('secret')
    expect(stored).not.toContain('words')
  })

  it('takes a pitch map by itself', async () => {
    const result = acceptChart(await chartOf(false))
    expect('chart' in result && result.chart.lyrics).toBeNull()
  })

  it('refuses what is not a chart, or not one anybody tuned', async () => {
    const chart = await chartOf()
    expect(acceptChart('hello')).toEqual({ refused: 'not a chart' })
    expect(acceptChart({ ...chart, videoId: 'nope' })).toEqual({ refused: 'not a chart' })
    expect(acceptChart({ ...chart, notes: chart.notes.slice(0, 3) })).toEqual({ refused: 'too few notes' })
    expect(acceptChart({ ...chart, notes: chart.notes.map(([t, , p]) => [t, 0, p]) })).toEqual({ refused: 'not a chart' })
    expect(acceptChart({ ...chart, notes: [...chart.notes].reverse() })).toEqual({ refused: 'out of order' })
    expect(acceptChart({ ...chart, notes: [...chart.notes, [400, 1, 60]] })).toEqual({ refused: 'past the end' })
    expect(acceptChart({ ...chart, span: { start: 0, end: 400 } })).toEqual({ refused: 'past the end' })
  })

  it('refuses readings that are not kana, so words cannot ride along in them', async () => {
    const chart = await chartOf()
    chart.lyrics!.lines[0].r = [[0, 2, 'lyrics here']]
    expect(acceptChart(chart)).toEqual({ refused: 'not a chart' })
  })
})

describe('handing a chart out', () => {
  it('puts which chart it is beside the chart’s own fields', async () => {
    const chart = await chartOf()
    const sent = JSON.parse(withMeta(JSON.stringify(chart), { id, version: 3, author: 'Mika "K"' })) as Record<string, unknown>
    expect(metaOf(sent)).toEqual({ id, version: 3, author: 'Mika "K"' })
    // An older app reads the chart and ignores the rest.
    expect(acceptChart(sent)).toEqual({ chart })
    expect(withMeta('{}', { id, version: 1, author: null })).toBe(`{"id":"${id}","version":1,"author":null}`)
  })

  it('reads nothing from an answer that does not say which chart it is', () => {
    expect(metaOf({ format: 1 })).toBeNull()
    expect(metaOf({ id: 'x', version: 1 })).toBeNull()
    expect(metaOf({ id, version: 0 })).toBeNull()
    expect(metaOf(null)).toBeNull()
    expect(metaOf({ id, version: 2 })).toEqual({ id, version: 2, author: null })
    expect(isChartId(id)).toBe(true)
    expect(isChartId(`${id}'; drop table chart;--`)).toBe(false)
  })
})

describe('what can be shared', () => {
  it('needs a song from YouTube that has been through the editor', () => {
    expect(shareBar('dQw4w9WgXcQ', true)).toBeNull()
    expect(shareBar('dQw4w9WgXcQ', false)).toBe('not edited')
    expect(shareBar(null, true)).toBe('not from YouTube')
  })

  it('shares lyric timings only for words that came from the lyrics database', async () => {
    expect(sharesLyrics('lookup:lrclib')).toBe(true)
    expect(sharesLyrics('transcribed')).toBe(false)
    expect(summarize(await chartOf(true))).toEqual({ notes: 12, lines: 2 })
    expect(summarize(await chartOf(false))).toEqual({ notes: 12, lines: 0 })
  })
})
