/**
 * Sharing a chart: what may be uploaded, how a stored chart is handed out,
 * and what the app tells the user before anything is sent.
 *
 * A chart (./chart.ts) holds timings, notes and a fingerprint of the lyrics:
 * never words, audio or video. Everything here keeps it that way: an upload
 * is accepted only if it survives `parseChart`, which rebuilds it field by
 * field, so nothing that is not a number, a fingerprint or kana gets through.
 *
 * Shared by the relay (cloud/src/charts.ts) and the app (src/main/charts.ts).
 */
import { parseChart, VIDEO_ID, type SharedChart } from './chart'
import type { Limit } from './account'

/** The largest chart the relay takes, in bytes. A long song with every word timed is a few hundred kilobytes. */
export const MAX_CHART_BYTES = 1_500_000
/** A chart with this many more "bad" than "good" reports is no longer handed out. */
export const HIDDEN_AT = -3
/** A pitch map with fewer notes than this is not one anybody tuned. */
const FEWEST_NOTES = 8

export const CHART_LIMITS = {
  /** Sharing a chart, per account. */
  upload: { name: 'chart', max: 10, seconds: 3600 },
  /** Saying a chart is good or bad, per account. */
  report: { name: 'report', max: 60, seconds: 3600 },
} as const satisfies Record<string, Limit>

export type ChartRefusal = 'not a chart' | 'too few notes' | 'out of order' | 'past the end'

/**
 * A chart someone wants to share, checked; or why it is refused.
 * What comes back is rebuilt from the checked pieces, and that, not what was sent, is what gets stored.
 */
export function acceptChart(value: unknown): { chart: SharedChart } | { refused: ChartRefusal } {
  const chart = parseChart(value)
  if (!chart) return { refused: 'not a chart' }
  if (chart.notes.length < FEWEST_NOTES) return { refused: 'too few notes' }
  const end = chart.audioSeconds + 5
  let last = -1
  for (const [start, length] of chart.notes) {
    // A note lasts some time: one with no length is not a note.
    if (length <= 0) return { refused: 'not a chart' }
    if (start < last) return { refused: 'out of order' }
    if (start + length > end) return { refused: 'past the end' }
    last = start
  }
  for (const line of chart.lyrics?.lines ?? []) {
    if (line.e < line.s || line.e > end) return { refused: 'past the end' }
  }
  if (chart.span && chart.span.end > end) return { refused: 'past the end' }
  return { chart }
}

/** What the relay adds to a chart when it hands one out: which one it is, and who shared it. */
export interface ChartMeta {
  id: string
  version: number
  /** The sharer's nickname; null for a chart added by hand, or whose sharer has since deleted their account. */
  author: string | null
}

const CHART_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isChartId = (value: unknown): value is string => typeof value === 'string' && CHART_ID.test(value)

/**
 * A stored chart as it is sent: the chart's own fields, with `id`, `version`
 * and `author` beside them. Older copies of the app read the chart and ignore the rest.
 * @param body the chart as stored: the JSON text of an object
 */
export function withMeta(body: string, meta: ChartMeta): string {
  const inner = body.trim().slice(1)
  return `{"id":${JSON.stringify(meta.id)},"version":${meta.version},"author":${JSON.stringify(meta.author)}${inner === '}' ? '' : ','}${inner}`
}

/** Which chart an answer from the relay is, or null if it does not say (an older relay, or a chart added by hand without an id). */
export function metaOf(value: unknown): ChartMeta | null {
  const raw = value as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || !isChartId(raw.id) || typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return null
  return { id: raw.id, version: raw.version, author: typeof raw.author === 'string' ? raw.author.slice(0, 40) : null }
}

/** Whether a song's chart can be shared, and if not, why. */
export type ShareBar = 'not from YouTube' | 'not edited'

/**
 * @param videoId the YouTube video the song came from, or null if it came from a file
 * @param edited  whether the song has been saved from the editor
 */
export function shareBar(videoId: string | null, edited: boolean): ShareBar | null {
  if (!videoId || !VIDEO_ID.test(videoId)) return 'not from YouTube'
  return edited ? null : 'not edited'
}

/**
 * Whether a song's lyric timings may be shared along with its notes. Words
 * that came from the public lyrics database can be found again by whoever uses
 * the chart; words transcribed by ear cannot, so those songs share only their pitch map.
 */
export const sharesLyrics = (lyricsSource: string): boolean => lyricsSource.startsWith('lookup')

/** What sharing would send, for the user to read before they agree. Counts only: it is shown, not sent. */
export interface ShareSummary {
  notes: number
  /** Timed lines, or 0 when only the pitch map is shared. */
  lines: number
}
export const summarize = (chart: SharedChart): ShareSummary => ({ notes: chart.notes.length, lines: chart.lyrics?.lines.length ?? 0 })
