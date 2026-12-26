// Drives the demo copy of the app through every page and saves screenshots,
// plus the frames of a recording of one song.
//   node capture.mjs <out-dir> <demo-library-dir>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const [out, library] = process.argv.slice(2)
// How late the pretend singer sings, in seconds: the app allows this long for sound to reach it.
const lead = 0.08
// The app is started with Chromium's remote-debugging port open on this number.
const PORT = 9341
fs.mkdirSync(path.join(out, 'frames'), { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function attach(match) {
  for (let attempt = 0; attempt < 40; attempt++) {
    // Chromium's debugging port: on this computer only, and it speaks nothing but plain http.
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    const page = targets.find((t) => t.type === 'page' && (match ? t.url.includes(match) : t.url.startsWith('file:')))
    if (page) {
      const ws = new WebSocket(page.webSocketDebuggerUrl)
      await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
      let nextId = 1
      const pending = new Map()
      const listeners = new Map()
      ws.onmessage = (message) => {
        const data = JSON.parse(message.data)
        if (data.id && pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id) }
        else if (data.method && listeners.has(data.method)) listeners.get(data.method)(data.params)
      }
      const send = (method, params = {}) => new Promise((resolve) => { const id = nextId++; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
      const run = async (expression) => {
        const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'page error')
        return reply.result.result.value
      }
      const shot = async (name) => {
        const reply = await send('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(reply.result.data, 'base64'))
        console.log('shot', name)
      }
      // Click the visible control whose text or label is `want`; `within` narrows it to a row holding that text.
      const click = (want, within) => run(`(() => {
        const want = ${JSON.stringify(want)}, within = ${JSON.stringify(within ?? null)}
        const all = [...document.querySelectorAll('button, [role=button], a')].filter((el) => el.offsetParent !== null && (el.innerText.trim() === want || el.getAttribute('aria-label') === want || el.innerText.trim().split('\\n')[0] === want))
        const el = within ? all.find((b) => { let row = b.parentElement; while (row.parentElement && [...row.parentElement.querySelectorAll('button')].filter((x) => x.innerText.trim() === want).length === 1) row = row.parentElement; return row.innerText.includes(within) }) : all[0]
        if (!el) throw new Error('nothing to click: ' + want + (within ? ' in ' + within : ''))
        el.click(); return true })()`)
      const type = (selector, text) => run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('no field ' + ${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
      const until = async (expression, seconds, what) => { for (let i = 0; i < seconds * 5; i++) { if (await run(expression)) return; await sleep(200) } throw new Error('never happened: ' + what) }
      return { send, run, shot, click, type, until, on: (method, fn) => listeners.set(method, fn) }
    }
    await sleep(250)
  }
  throw new Error('no page matching ' + match)
}

const notes = (id) => JSON.parse(fs.readFileSync(path.join(library, '_work', id + '.notes.json'), 'utf8'))
const visible = (text) => `[...document.querySelectorAll('button')].some((b) => b.offsetParent !== null && b.innerText.trim() === ${JSON.stringify(text)})`

const app = await attach()
await app.send('Page.enable')
await app.send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(path.join(here, 'singer.js'), 'utf8') })
await app.send('Page.reload')
await sleep(1500)
// A new settings folder opens on the first-time setup: one picture of it, then on to the app.
await app.until(visible('Skip setup'), 15, 'the first-time setup')
await sleep(1500)
await app.shot('welcome')
await app.click('Skip setup')
await app.until(visible('Sing now'), 15, 'the library')
await sleep(1500)

// A queue with three people in it.
const NAME = 'input[placeholder="Your name"]'
for (const [singer, song] of [['Alex', 'Amazing Grace'], ['Sam', 'Auld Lang Syne'], ['Riko', 'さくら さくら']]) {
  await app.type(NAME, singer); await sleep(250)
  await app.click('Queue', song); await sleep(350)
}
await app.type(NAME, 'Mika'); await sleep(5500)
await app.shot('library')

await app.run(`[...document.querySelectorAll('button.star-chip')].find((b) => b.innerText.includes('95.208')).click()`)
await sleep(1500)
await app.shot('song-stars')
await app.run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
await sleep(600)

await app.click('Settings'); await sleep(1500)
await app.shot('settings')
await app.click('Songs'); await sleep(800)

// The phone remote, in a phone-sized window.
await app.run(`window.utabako.getRemote().then(({ url }) => console.log('DEMO-OPEN-PHONE ' + url.replace(/\\/\\/[^:]+:/, '//127.0.0.1:')))`)
const phone = await attach('/r/')
await sleep(2000)
await phone.type(NAME, 'Riko'); await sleep(200)
await phone.click('Continue'); await sleep(1200)

// One whole song, recorded.
const frames = []
app.on('Page.screencastFrame', (frame) => {
  const file = path.join(out, 'frames', String(frames.length).padStart(5, '0') + '.jpg')
  fs.writeFileSync(file, Buffer.from(frame.data, 'base64'))
  frames.push({ file, at: frame.metadata.timestamp })
  void app.send('Page.screencastFrameAck', { sessionId: frame.sessionId })
})
await app.run(`(window.__demoSong = { notes: ${JSON.stringify(notes('demo-twinkle'))}, misses: [9, 24, 31], lead: ${lead} }, true)`)
await app.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1360, maxHeight: 860, everyNthFrame: 2 })
await sleep(1200)
const marks = { start: Date.now() }
await app.click('Sing now', 'Twinkle, Twinkle')
await app.until(visible('Finish'), 15, 'the song starting')
marks.playing = Date.now()
await sleep(12500); await app.shot('stage')
await sleep(1500); await phone.shot('remote-home')
await sleep(9000); await app.shot('stage-2')
await app.until(visible('Sing it again'), 60, 'the results')
marks.results = Date.now()
await sleep(1000); await app.click('Score').catch(() => undefined)
await sleep(9000); await app.shot('results-score')
await sleep(1500)
await app.send('Page.stopScreencast')
marks.end = Date.now()
await app.click('Voice'); await sleep(2500); await app.shot('results-voice')
console.log('voice report:', (await app.run(`document.body.innerText.match(/Joining notes\\s+([^\\n]+)/)?.[1] + ' | ' + document.body.innerText.match(/Time on the note\\s+([^\\n]+)/)?.[1] + ' | ' + document.body.innerText.match(/([0-9.]+)\\s*pts/)?.[1]`)))
fs.writeFileSync(path.join(out, 'frames.json'), JSON.stringify({ frames, marks }))
await app.click('Back to songs'); await sleep(1200)

// A Japanese song, for the furigana.
await app.run(`(window.__demoSong = { notes: ${JSON.stringify(notes('demo-sakura'))}, misses: [14], lead: ${lead} }, true)`)
await app.click('Sing now', 'さくら さくら')
await app.until(visible('Finish'), 15, 'the second song starting')
await sleep(14500); await app.shot('stage-japanese')
await phone.shot('remote-playing')
await app.click('Exit').catch(() => app.click('Finish')); await sleep(1500)
if (await app.run(visible('Back to songs'))) { await app.click('Back to songs'); await sleep(800) }

await phone.click('Songs'); await sleep(1200); await phone.shot('remote-songs')
await phone.click('Back').catch(() => undefined); await sleep(700)
await phone.click('Song Stars'); await sleep(1200); await phone.shot('remote-stars')
console.log('done:', frames.length, 'frames')
process.exit(0)
