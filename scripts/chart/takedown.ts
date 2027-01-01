/**
 * Take down every shared chart for a video, in one step, and stop new ones
 * being shared for it. For whoever runs the relay; there is no route for this.
 *
 *   bun scripts/chart/takedown.ts <video id or YouTube address> [--note "why"]
 *   bun scripts/chart/takedown.ts <video id> --undo      let charts be shared for it again
 *   bun scripts/chart/takedown.ts <video id> --print     only print the SQL
 *
 * Without --print it runs the SQL on the live database (`wrangler d1 execute
 * open-karaoke --remote`, from cloud/), so wrangler must be signed in to the
 * account the relay runs under. A takedown hides the charts (sets `removed_at`)
 * rather than erasing them; --undo does not bring them back, it only lifts the ban.
 * The relay keeps handing out a chart it has already sent for up to five
 * minutes (its answers are cached that long).
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { VIDEO_ID } from '../../src/shared/chart'
import { takedownSql } from '../../src/shared/takedown'
import { parseYouTubeUrl } from '../../src/shared/youtube'

if (import.meta.main) {
  const args = process.argv.slice(2)
  const flag = (name: string) => args.includes(name)
  const noteAt = args.indexOf('--note')
  const given = args.find((arg, index) => !arg.startsWith('--') && index !== noteAt + 1) ?? ''
  const videoId = VIDEO_ID.test(given) ? given : parseYouTubeUrl(given)
  if (!videoId) {
    console.error('Usage: bun scripts/chart/takedown.ts <video id or YouTube address> [--note "why"] [--undo] [--print]')
    process.exit(2)
  }
  const sql = takedownSql(videoId, { undo: flag('--undo'), note: noteAt >= 0 ? args[noteAt + 1] : undefined })
  if (flag('--print')) {
    console.log(sql)
    process.exit(0)
  }
  const folder = mkdtempSync(path.join(tmpdir(), 'open-karaoke-takedown-'))
  const file = path.join(folder, 'takedown.sql')
  writeFileSync(file, sql)
  const ran = spawnSync('bunx', ['wrangler', 'd1', 'execute', 'open-karaoke', '--remote', '--file', file], { cwd: path.resolve(import.meta.dir, '../../cloud'), stdio: 'inherit' })
  rmSync(folder, { recursive: true, force: true })
  if (ran.status === 0) console.log(flag('--undo') ? `Charts may be shared for ${videoId} again.` : `Every chart for ${videoId} is taken down, and no new one will be accepted.`)
  process.exit(ran.status ?? 1)
}
