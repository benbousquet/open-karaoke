/**
 * Write out the shared chart for a song in the library, to seed the charts
 * database by hand until charts can be uploaded from the app.
 *
 *   bun scripts/chart/export.ts "<song>.uta"            the chart, as JSON
 *   bun scripts/chart/export.ts "<song>.uta" --sql      an SQL statement that adds it
 *
 * Then, in cloud/:  bunx wrangler d1 execute open-karaoke-charts --remote --file chart.sql
 *
 * The chart holds timings, notes and a fingerprint of the lyrics: no words,
 * no audio. Songs whose words were transcribed share only their notes.
 */
import { randomUUID } from 'node:crypto'
import StreamZip from 'node-stream-zip'
import { toChart } from '../../src/shared/chart'
import type { Lyrics, Melody, SongManifest } from '../../src/shared/types'

const [file, flag] = process.argv.slice(2)
if (!file) {
  console.error('Usage: bun scripts/chart/export.ts "<song>.uta" [--sql]')
  process.exit(2)
}
const zip = new StreamZip.async({ file })
const read = async <T>(name: string) => JSON.parse((await zip.entryData(name)).toString('utf8')) as T
const manifest = await read<SongManifest>('manifest.json')
const lyrics = await read<Lyrics>('lyrics.json')
const melody = await read<Melody>('melody.json')
await zip.close()

if (manifest.source.kind !== 'youtube') {
  console.error('Only songs that came from a YouTube video can be shared: a chart is found by the video it is for.')
  process.exit(1)
}
// Words that came from a lyrics database can be found again by whoever uses the chart; transcribed ones cannot.
const fromDatabase = lyrics.source.startsWith('lookup')
const chart = await toChart({ lines: lyrics.lines, notes: melody.notes, span: manifest.span ?? null }, manifest.source.videoId, manifest.duration, fromDatabase)
const body = JSON.stringify(chart)

if (flag === '--sql') {
  const quoted = (value: string) => `'${value.replace(/'/g, "''")}'`
  console.log(`insert into chart (id, video_id, audio_seconds, body, created_at) values (${quoted(randomUUID())}, ${quoted(chart.videoId)}, ${chart.audioSeconds}, ${quoted(body)}, ${quoted(new Date().toISOString())});`)
} else {
  console.log(body)
}
