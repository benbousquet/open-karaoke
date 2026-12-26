/**
 * Video titles as people would say them.
 *
 * Uploaders pad titles for search: "ARTIST - Song [Official Music Video] 4K".
 * On a list of songs that padding is noise, and it pushes the song's name off
 * the end of the line. This strips it for display. The title a song is saved
 * under is worked out separately when the song is made; this never changes it.
 */

/** What may sit inside brackets and be dropped: the kind of upload, not part of the song's name. */
const PADDING = /official|music\s*video|\bm\s*\/?\s*v\b|lyric|\baudio\b|\bvideo\b|visuali[sz]er|\b[48]k\b|\bhd\b|\bhq\b|remaster|full\s*ver|公式|ミュージックビデオ|歌詞|官方|完整版|高清/i
/** The same words trailing after a dash or bar: "Song - Official Video", "Song | Lyrics". */
const TRAILING = /\s*[-–—|｜]\s*(?:the\s+)?(?:official\s+)?(?:music\s+video|lyric(?:s)?\s+video|video|audio|lyrics?|mv|m\/v|visuali[sz]er)\s*$/i
/** What a channel adds to an artist's name. */
const CHANNEL_EXTRAS = /\s*(?:-\s*topic|vevo|official(?:\s+(?:channel|youtube\s+channel))?|公式(?:チャンネル)?|channel)\s*$/i

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * @param title  the video's title as uploaded
 * @param artist the artist or channel it came from, if known: a title that
 *               opens with that name and a dash loses it ("RADWIMPS - Song" → "Song")
 */
export function tidyTitle(title: string, artist?: string | null): string {
  let tidy = title
    // Brackets of every kind whose contents are padding.
    .replace(/[([【「『［（]([^)\]】」』］）]*)[)\]】」』］）]/g, (whole, inside: string) => (PADDING.test(inside) ? ' ' : whole))
    .replace(TRAILING, '')
    .replace(/\s{2,}/g, ' ')
    .trim()

  const name = artist?.replace(CHANNEL_EXTRAS, '').trim()
  if (name) {
    const opened = new RegExp(`^${escape(name)}\\s*[-–—:：|｜]\\s*`, 'i').exec(tidy)
    if (opened && tidy.length > opened[0].length) tidy = tidy.slice(opened[0].length).trim()
  }
  // A title that was nothing but padding is left as it was.
  return tidy || title.trim()
}
