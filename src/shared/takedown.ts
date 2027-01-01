/**
 * The SQL that takes down every shared chart for a video in one step, and
 * stops new ones being shared for it. Run by scripts/chart/takedown.ts.
 */
import { VIDEO_ID } from './chart'

const quoted = (value: string) => `'${value.replace(/'/g, "''")}'`

/** The SQL for a takedown (or for lifting one). The video id is checked before it goes anywhere near SQL. */
export function takedownSql(videoId: string, options: { undo?: boolean; note?: string; now?: string } = {}): string {
  if (!VIDEO_ID.test(videoId)) throw new Error('Not a YouTube video id.')
  if (options.undo) return `delete from takedown where video_id = ${quoted(videoId)};`
  const now = quoted(options.now ?? new Date().toISOString())
  return [
    `insert into takedown (video_id, created_at, note) values (${quoted(videoId)}, ${now}, ${options.note ? quoted(options.note.slice(0, 500)) : 'null'}) on conflict (video_id) do nothing;`,
    `update chart set removed_at = ${now} where video_id = ${quoted(videoId)} and removed_at is null;`,
  ].join('\n')
}
