/**
 * Where a singer's key for a song is remembered.
 *
 * The right key depends on both the voice and the song, so it is kept per
 * person per song: Mika's +2 on one song says nothing about Ren, or about
 * Mika on another song. Names are matched loosely ("Mika", " mika ") so a
 * stray capital or space doesn't lose someone's keys.
 */
export function keyMemoryName(singer: string, songId: string): string {
  const who = singer.trim().toLocaleLowerCase() || 'guest'
  return `key:${who}:${songId}`
}
