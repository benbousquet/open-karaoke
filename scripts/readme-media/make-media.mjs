// Turns what capture.mjs saved into the files the README shows.
//   node make-media.mjs <captures-dir> <ffmpeg> <docs/media dir>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const [shots, ffmpeg, media] = process.argv.slice(2)
fs.mkdirSync(media, { recursive: true })
const run = (...args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })

// Screenshots: taken at twice the size, kept at a width that reads well on GitHub.
const pictures = {
  library: 'library', stage: 'stage', 'stage-japanese': 'stage-japanese', 'results-score': 'results', 'results-voice': 'voice-report',
  'song-stars': 'song-stars', settings: 'settings', welcome: 'welcome', 'remote-home': 'remote-home', 'remote-songs': 'remote-songs', 'remote-stars': 'remote-stars',
}
for (const [from, to] of Object.entries(pictures)) {
  const width = from.startsWith('remote-') ? 600 : 1600
  run('-i', path.join(shots, from + '.png'), '-vf', `scale=${width}:-2:flags=lanczos`, '-q:v', '3', path.join(media, to + '.jpg'))
}

// The recording arrives as loose frames, each with the moment it was drawn.
const { frames, marks } = JSON.parse(fs.readFileSync(path.join(shots, 'frames.json'), 'utf8'))
const zero = frames[0].at
const list = frames.map((frame, index) => `file '${frame.file}'\nduration ${((frames[index + 1]?.at ?? frame.at + 0.04) - frame.at).toFixed(4)}`).join('\n')
const concat = path.join(shots, 'frames.txt')
fs.writeFileSync(concat, list + `\nfile '${frames.at(-1).file}'\n`)
const whole = path.join(media, 'demo.mp4')
run('-f', 'concat', '-safe', '0', '-i', concat, '-vf', 'fps=30,scale=1360:-2,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-movflags', '+faststart', '-an', whole)

// The picture at the top of the README: a few seconds of singing, then the score arriving.
// `marks` are wall-clock times; the first frame was drawn about when recording began.
const startedAt = marks.start - 1200
const at = (mark, plus) => ((mark - startedAt) / 1000 + plus).toFixed(2)
const cuts = [[at(marks.playing, 6.5), 8.5], [at(marks.results, 0.1), 7.5]]
const parts = cuts.map(([from, length], index) => `[0:v]trim=start=${from}:duration=${length},setpts=PTS-STARTPTS[p${index}]`).join(';')
const filter = `${parts};[p0][p1]concat=n=2:v=1,fps=12,scale=720:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[pal];[b][pal]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`
run('-i', whole, '-filter_complex', filter, path.join(media, 'demo.gif'))
for (const name of fs.readdirSync(media)) console.log(String(Math.round(fs.statSync(path.join(media, name)).size / 1024)).padStart(7), 'KB ', name)
void zero
