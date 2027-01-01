/**
 * Looking for a shared chart for a song, and laying it over the song.
 *
 * Asking sends the relay one thing: the YouTube video's id and the recording's
 * length. So it only happens when the user has switched shared charts on, and
 * never while Open Karaoke cloud is switched off.
 */
import { promises as fs, readFileSync } from 'node:fs'
import { applyChart, parseChart, type SharedChart } from '@shared/chart'
import { isChartId, metaOf, type ChartMeta } from '@shared/chartShare'
import { chartPath } from '@shared/chartQuery'
import type { SongEdit } from '@shared/edit'
import { cloudAllowed } from './cloud'
import { RELAY } from './relay'

/** A chart as the relay handed it out: the chart, and which one it is (null from a relay that does not say). */
interface Found {
  chart: SharedChart
  meta: ChartMeta | null
}

async function fetchChart(videoId: string, seconds: number, base: string): Promise<Found | null> {
  // With Open Karaoke cloud switched off, nothing is asked of its servers.
  if (!cloudAllowed()) return null
  try {
    const response = await fetch(base + chartPath(videoId, seconds), { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const body = await response.text()
    // A chart is small; anything huge is not one.
    if (body.length > 2_000_000) return null
    const value: unknown = JSON.parse(body)
    const chart = parseChart(value)
    return chart && chart.videoId === videoId ? { chart, meta: metaOf(value) } : null
  } catch {
    return null
  }
}

/** The shared chart for a video, or null if there is none (or the relay cannot be reached). */
export const findChart = async (videoId: string, seconds: number, base = RELAY): Promise<SharedChart | null> => (await fetchChart(videoId, seconds, base))?.chart ?? null

export type ChartOutcome = 'none' | 'different recording' | 'notes only' | 'lyrics and notes'

/**
 * Find a chart for a song and work out the song with it applied.
 * @returns what was found, and the changed song when there is something to save
 */
export async function withChart(videoId: string, seconds: number, song: SongEdit, base = RELAY): Promise<{ outcome: ChartOutcome; song?: SongEdit; from?: ChartMeta | null }> {
  const found = await fetchChart(videoId, seconds, base)
  if (!found) return { outcome: 'none' }
  const applied = await applyChart(found.chart, song, seconds)
  if ('miss' in applied) return { outcome: applied.miss === 'length' ? 'different recording' : 'none' }
  return { outcome: applied.lyrics ? 'lyrics and notes' : 'notes only', song: applied.song, from: found.meta }
}

// ---- sharing, and saying what a shared chart was like

/** Why the relay did not take something, in a form the window can put into words. */
export type CloudRefusal = 'cloud off' | 'signed out' | 'too many' | 'not accepted' | 'taken down' | 'unreachable'

const refusalOf = (status: number): CloudRefusal => (status === 401 ? 'signed out' : status === 429 ? 'too many' : status === 451 ? 'taken down' : 'not accepted')

async function post(path: string, authorization: string | null, body: unknown, base: string): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; why: CloudRefusal }> {
  if (!cloudAllowed()) return { ok: false, why: 'cloud off' }
  if (!authorization) return { ok: false, why: 'signed out' }
  try {
    const response = await fetch(base + path, { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
    if (!response.ok) return { ok: false, why: refusalOf(response.status) }
    return { ok: true, value: ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown> }
  } catch {
    return { ok: false, why: 'unreachable' }
  }
}

/**
 * Share a song's chart. What is sent is the chart and nothing else: timings,
 * notes and a fingerprint of the lyrics, never the words, audio or video.
 * @param authorization the signed-in account's header (see Account.authorization)
 * @returns which chart it became, or why it was not taken
 */
export async function shareChart(chart: SharedChart, authorization: string | null, base = RELAY): Promise<{ ok: true; meta: ChartMeta } | { ok: false; why: CloudRefusal }> {
  const sent = await post('/charts', authorization, chart, base)
  if (!sent.ok) return sent
  const meta = metaOf({ ...sent.value, author: null })
  return meta ? { ok: true, meta } : { ok: false, why: 'not accepted' }
}

/** Say that a shared chart was good, or not. @returns null if it was taken, or why not */
export async function reportChart(chartId: string, good: boolean, authorization: string | null, base = RELAY): Promise<CloudRefusal | null> {
  if (!isChartId(chartId)) return 'not accepted'
  const sent = await post(`/charts/${chartId}/report`, authorization, { good }, base)
  return sent.ok ? null : sent.why
}

/**
 * Which shared chart each song is using, kept between runs: the one it was
 * given when it was made, or the one its owner shared from it. Needed to rate
 * a chart, and later to put a score on that chart's board.
 */
export interface ChartLink extends ChartMeta {
  /** True when this computer's account shared it. */
  mine: boolean
  /** What this computer's account last said of it, if anything. */
  said?: 'good' | 'bad'
}

export class ChartLinks {
  private links: Record<string, ChartLink> = {}
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (saved && typeof saved === 'object') {
        for (const [songId, link] of Object.entries(saved as Record<string, ChartLink>)) {
          const meta = metaOf(link)
          if (meta) this.links[songId] = { ...meta, mine: link.mine === true, ...(link.said === 'good' || link.said === 'bad' ? { said: link.said } : {}) }
        }
      }
    } catch {
      // none yet
    }
  }

  of(songId: string): ChartLink | null {
    return this.links[songId] ?? null
  }

  /** Remember (or with null, forget) the chart a song uses. */
  set(songId: string, link: ChartLink | null): void {
    if (link) this.links[songId] = link
    else delete this.links[songId]
    // One write at a time, each with the list as it then stands: two at once could leave the file garbled.
    this.writing = this.writing.then(() => fs.writeFile(this.file, JSON.stringify(this.links))).catch(() => undefined)
  }
}
