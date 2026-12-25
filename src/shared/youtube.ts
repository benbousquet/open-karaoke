const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'])
const ID = /^[\w-]{11}$/

/**
 * The 11-character video id from a YouTube link, or null for anything else.
 *
 * Doubles as the gatekeeper for phone requests: only links that pass this
 * are ever handed to the downloader.
 */
export function parseYouTubeUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!HOSTS.has(url.hostname)) return null

  let id: string | null = null
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1)
  else if (url.pathname === '/watch') id = url.searchParams.get('v')
  else {
    const match = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)
    id = match ? match[1] : null
  }
  return id && ID.test(id) ? id : null
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}
