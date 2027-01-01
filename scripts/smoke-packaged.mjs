// Starts the packaged app and checks that it really works: the one test that
// runs what people will actually install.
//
//   bun run dist:dir && bun run smoke        (or after `bun run dist`)
//   node scripts/smoke-packaged.mjs --installers   also expects what a full build adds
//
// It runs the app the way a new computer would: its own empty settings and
// songs folders, and neither `uv` nor Node to be found on the system. So it
// also proves that the app brings both with it. Your own songs and settings
// are not touched. A window appears for a few seconds.
//
// It does not make a song: that downloads over a gigabyte of libraries. `uv`
// is told to stay offline, so the first search fails quickly, and the check
// is that the app's own `uv` ran and the failure was explained.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VERSION as UV_VERSION } from './fetch-uv.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const installers = process.argv.includes('--installers')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let failures = 0
const pass = (what) => console.log(`  ✓ ${what}`)
const fail = (what, detail = '') => {
  failures++
  console.log(`  ✗ ${what}${detail ? `\n      ${String(detail).split('\n').join('\n      ')}` : ''}`)
}
const check = (ok, what, detail) => (ok ? pass(what) : fail(what, detail))

// ---------------------------------------------------------------- find the app

function findApp() {
  const places = {
    darwin: [`mac-${process.arch}`, 'mac-arm64', 'mac'].map((dir) => ({
      program: path.join(dist, dir, 'Open Karaoke.app', 'Contents', 'MacOS', 'Open Karaoke'),
      resources: path.join(dist, dir, 'Open Karaoke.app', 'Contents', 'Resources'),
      // The copy the app starts as its JavaScript engine: this one never shows in the Dock.
      helper: path.join(dist, dir, 'Open Karaoke.app', 'Contents', 'Frameworks', 'Open Karaoke Helper.app', 'Contents', 'MacOS', 'Open Karaoke Helper'),
    })),
    win32: ['win-unpacked', `win-${process.arch}-unpacked`].map((dir) => ({
      program: path.join(dist, dir, 'Open Karaoke.exe'),
      resources: path.join(dist, dir, 'resources'),
    })),
    linux: ['linux-unpacked', `linux-${process.arch}-unpacked`].map((dir) => ({
      program: path.join(dist, dir, 'open-karaoke'),
      resources: path.join(dist, dir, 'resources'),
    })),
  }[process.platform] ?? []
  return places.find((place) => fs.existsSync(place.program))
}

const app = findApp()
if (!app) {
  console.error(`No packaged app for this system in ${dist}. Build one first: bun run dist:dir`)
  process.exit(2)
}
console.log(`Packaged app: ${path.relative(root, app.program)}`)

// ---------------------------------------------------------------- what is in it

console.log('\nWhat was packaged')
const inResources = (...parts) => path.join(app.resources, ...parts)
check(fs.existsSync(inResources('app.asar')), 'the app itself (app.asar)')
for (const file of ['pyproject.toml', 'uv.lock', path.join('utabako_pipeline', '__main__.py')]) {
  check(fs.existsSync(inResources('pipeline', file)), `the song processor as a real file: pipeline/${file.replaceAll('\\', '/')}`)
}
check(fs.existsSync(inResources('resources', 'remote', 'index.html')), 'the phone remote’s page as a real file')
// The two tools that used to be installed by hand. Both are run here the way the app runs them.
const uv = inResources('bin', process.platform === 'win32' ? 'uv.exe' : 'uv')
try {
  const said = execFileSync(uv, ['--version'], { encoding: 'utf8' }).trim()
  check(said.startsWith(`uv ${UV_VERSION} `), `its own uv, and it runs: ${said}`, `expected uv ${UV_VERSION}, the version written in scripts/fetch-uv.mjs`)
} catch (error) {
  fail('its own uv, and it runs', `${uv}\n${error.message}`)
}
try {
  // Exactly how yt-dlp starts Node: the script arrives on standard input, with Node's permission system on.
  const engine = app.helper ?? app.program
  const said = execFileSync(engine, ['--permission', '-'], { input: 'console.log(process.version)', encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim()
  // yt-dlp refuses a Node older than 22.
  check(Number(/^v(\d+)\./.exec(said)?.[1]) >= 22, `it can act as the downloader’s JavaScript engine: Node ${said}`, `it answered ${JSON.stringify(said)}`)
} catch (error) {
  fail('it can act as the downloader’s JavaScript engine', error.message)
}
check(!fs.existsSync(inResources('pipeline', '.venv')), 'no Python libraries from the machine that built it')
check(!fs.existsSync(inResources('pipeline', 'tests')), 'no test files')
if (installers) {
  const updateConfig = inResources('app-update.yml')
  const text = fs.existsSync(updateConfig) ? fs.readFileSync(updateConfig, 'utf8') : ''
  check(/provider: github/.test(text) && /repo: open-karaoke/.test(text), 'where to look for updates (app-update.yml)', text || 'the file is missing')
  const made = fs.readdirSync(dist)
  const wanted = { darwin: [/\.dmg$/, /\.zip$/, /^latest-mac\.yml$/], win32: [/\.exe$/, /^latest\.yml$/], linux: [/\.AppImage$/, /\.deb$/, /^latest-linux\.yml$/] }[process.platform]
  for (const pattern of wanted) check(made.some((name) => pattern.test(name)), `an installer file matching ${pattern}`, made.join(', '))
}

// ---------------------------------------------------------------- run it

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'song-star-smoke-'))
const home = path.join(work, 'home')
const settings = path.join(work, 'settings')
const songs = path.join(work, 'songs')
fs.mkdirSync(home)
const port = await freePort()

// A pretend home folder and a bare PATH: nothing installed on this computer can help the app.
const windows = process.platform === 'win32'
const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  PATH: windows ? `${systemRoot}\\System32;${systemRoot}` : '/usr/bin:/bin:/usr/sbin:/sbin',
  UTABAKO_LIBRARY: songs,
  // uv starts with nothing saved and may not download: setting the song processor up fails at once.
  UV_OFFLINE: '1',
  UV_CACHE_DIR: path.join(work, 'uv-cache'),
  UV_PYTHON_INSTALL_DIR: path.join(work, 'uv-python'),
}
if (windows) env.Path = env.PATH

const args = [`--user-data-dir=${settings}`, `--remote-debugging-port=${port}`]
// CI machines for Linux have no screen sandbox to offer, and no graphics card.
if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu')

let output = ''
const child = spawn(app.program, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', (chunk) => (output += chunk))
child.stderr.on('data', (chunk) => (output += chunk))
let exited = null
child.on('exit', (code, signal) => (exited = { code, signal }))
child.on('error', (error) => (exited = { error }))

async function finish() {
  if (!exited) child.kill()
  for (let i = 0; i < 50 && !exited; i++) await sleep(100)
  if (!exited) child.kill('SIGKILL')
  await sleep(300)
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    // Windows can hold a file open a moment longer; a leftover temporary folder is not a failure
  }
  if (failures) {
    console.log(`\nWhat the app printed:\n${output.trim().split('\n').slice(-40).join('\n') || '(nothing)'}`)
    console.log(`\n${failures} check${failures === 1 ? '' : 's'} failed.`)
  } else console.log('\nAll checks passed.')
  process.exit(failures ? 1 : 0)
}
setTimeout(() => {
  fail('finished within three minutes')
  void finish()
}, 180_000).unref()

/** The app's window, reached through Chromium's debugging port (this computer only, plain http). */
async function connect() {
  for (let attempt = 0; attempt < 240; attempt++) {
    if (exited) throw new Error(`the app stopped before its window opened (${JSON.stringify(exited)})`)
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      const page = targets.find((target) => target.type === 'page' && target.url.includes('index.html'))
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => {
          socket.onopen = resolve
          socket.onerror = reject
        })
        let nextId = 1
        const waiting = new Map()
        socket.onmessage = (message) => {
          const data = JSON.parse(message.data)
          waiting.get(data.id)?.(data)
          waiting.delete(data.id)
        }
        return async (expression) => {
          const reply = await new Promise((resolve) => {
            const id = nextId++
            waiting.set(id, resolve)
            socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true } }))
          })
          if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'error in the window')
          return reply.result.result.value
        }
      }
    } catch {
      // not listening yet
    }
    await sleep(250)
  }
  throw new Error('its window never opened')
}

console.log('\nStarting it')
try {
  const inWindow = await connect()
  pass('it starts and opens its window')

  for (let i = 0; i < 40 && !(await inWindow(`document.querySelector('#root')?.children.length > 0`)); i++) await sleep(250)
  check((await inWindow(`document.title`)) === 'Open Karaoke' && (await inWindow(`document.querySelector('#root')?.children.length > 0`)), 'the window shows the app')

  const state = await inWindow(`window.utabako.getState()`)
  check(Array.isArray(state?.library) && state.library.length === 0 && Array.isArray(state.queue) && state.stage?.phase === 'idle', 'the window can talk to the app, which starts with no songs and nothing playing', JSON.stringify(state)?.slice(0, 300))

  check(fs.existsSync(songs), 'it makes its songs folder')
  check(fs.existsSync(path.join(settings, 'cache', 'covers')), 'it keeps its settings in its own settings folder')

  const remote = await inWindow(`window.utabako.getRemote()`)
  const address = new URL(remote.url)
  check(remote.qrDataUrl?.startsWith('data:image/png'), 'it makes the QR code for phones')
  const page = await fetch(`http://127.0.0.1:${address.port}${address.pathname}`)
  const html = await page.text()
  check(page.status === 200 && /<html/i.test(html) && html.length > 5000, 'the phone remote is served from the packaged page', `status ${page.status}, ${html.length} characters`)
  const stranger = await fetch(`http://127.0.0.1:${address.port}/r/not-the-code`)
  check(stranger.status !== 200, 'the remote is not served without this session’s code', `status ${stranger.status}`)

  // The app's own uv runs, cannot download (see UV_OFFLINE above), and says so. Before uv came with the
  // app, this search failed with "Could not find `uv`" on a computer that did not have it installed.
  const said = await inWindow(`window.utabako.search('twinkle twinkle').then(() => 'it searched', (error) => String(error.message ?? error))`)
  check(/Song processor stopped/.test(said) && !/Could not find .uv./.test(said), 'with nothing installed, searching runs the app’s own uv (kept offline here, so it stops and says so)', said)
  await sleep(300)
  check(/Song processor is not ready/.test(output), 'and starting up carried on although the song processor could not be set up', 'no "Song processor is not ready" line was printed')

  await sleep(500)
  check(!exited, 'it is still running', JSON.stringify(exited))
  const alarming = output.split('\n').filter((line) => /Uncaught|UnhandledPromiseRejection|Unhandled rejection|A JavaScript error occurred|Cannot find module/i.test(line))
  check(alarming.length === 0, 'nothing went wrong behind the scenes', alarming.join('\n'))
} catch (error) {
  fail('the app could be started and examined', error.message)
}
await finish()
