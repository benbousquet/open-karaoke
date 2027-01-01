/** Asking the relay for a chart: the address to ask at, and how the relay reads it. */
import { VIDEO_ID } from './chart'

/** Where to ask for the chart of `videoId`, for a recording `seconds` long. */
export const chartPath = (videoId: string, seconds: number): string => `/charts/${videoId}?seconds=${seconds.toFixed(1)}`

/** What a request asks for, or null if it is not a well-formed request for a chart. */
export function chartQuery(pathname: string, search: string): { videoId: string; seconds: number } | null {
  const videoId = /^\/charts\/([^/]+)$/.exec(pathname)?.[1] ?? ''
  const seconds = Number(new URLSearchParams(search).get('seconds'))
  if (!VIDEO_ID.test(videoId) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 36_000) return null
  return { videoId, seconds }
}
