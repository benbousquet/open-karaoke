/**
 * Looking for a shared chart for a song, and laying it over the song.
 *
 * Asking sends the relay one thing: the YouTube video's id and the recording's
 * length. So it only happens when the user has switched shared charts on, and
 * never while Open Karaoke cloud is switched off.
 */
import { applyChart, parseChart, type SharedChart } from '@shared/chart'
import { chartPath } from '@shared/chartQuery'
import type { SongEdit } from '@shared/edit'
import { features } from '@shared/features'
import { cloudAllowed } from './cloud'
import { RELAY } from './relay'

/** The shared chart for a video, or null if there is none (or the relay cannot be reached). */
export async function findChart(videoId: string, seconds: number, base = RELAY): Promise<SharedChart | null> {
  // Not released yet (see features.ts); and with Open Karaoke cloud switched off, nothing is asked of its servers.
  if (!features.sharedCharts || !cloudAllowed()) return null
  try {
    const response = await fetch(base + chartPath(videoId, seconds), { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const body = await response.text()
    // A chart is small; anything huge is not one.
    if (body.length > 2_000_000) return null
    const chart = parseChart(JSON.parse(body))
    return chart && chart.videoId === videoId ? chart : null
  } catch {
    return null
  }
}

export type ChartOutcome = 'none' | 'different recording' | 'notes only' | 'lyrics and notes'

/**
 * Find a chart for a song and work out the song with it applied.
 * @returns what was found, and the changed song when there is something to save
 */
export async function withChart(videoId: string, seconds: number, song: SongEdit, base = RELAY): Promise<{ outcome: ChartOutcome; song?: SongEdit }> {
  const chart = await findChart(videoId, seconds, base)
  if (!chart) return { outcome: 'none' }
  const applied = await applyChart(chart, song, seconds)
  if ('miss' in applied) return { outcome: applied.miss === 'length' ? 'different recording' : 'none' }
  return { outcome: applied.lyrics ? 'lyrics and notes' : 'notes only', song: applied.song }
}
