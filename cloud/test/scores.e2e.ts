/**
 * Public scores, end to end, on this machine: the relay under
 * `wrangler dev --local` with a throwaway database and the stand-in sign-in.
 *
 *   bun cloud/test/scores.e2e.ts
 *
 * It sings a ten-second "song" and really waits for it, because the relay
 * checks that the song's length has passed.
 */
import { toChart } from '../../src/shared/chart'
import { parseBoard, parseReplay } from '../../src/shared/publicScore'
import { ScoreKeeper } from '../../src/shared/scoring'
import { takedownSql } from '../../src/shared/takedown'
import { inKey, readings, rescore, TraceRecorder, type Trace } from '../../src/shared/trace'
import type { Note } from '../../src/shared/types'
import { check, done, startRelay } from './harness'
import { appSession, startStandIn } from './standin'

const standIn = await startStandIn()
const relay = await startRelay({ migrations: ['0001_charts.sql', '0002_accounts.sql', '0003_chart_sharing.sql', '0004_scores.sql'], vars: standIn.vars })
const { origin } = relay

const VIDEO = 'dQw4w9WgXcQ'
/** Ten notes over about nine seconds. */
const notes: Note[] = Array.from({ length: 10 }, (_, index) => ({ t: 1 + index * 0.85, d: 0.7, p: 60 + (index % 5) }))
const SONG = 10
const noise = (seed: number): number => {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}
/** A trace of the notes being sung, in `key`. `voice` says how far off the note the singer is at each moment. */
function sing(voice: (note: Note, time: number, frame: number) => number | null, key = 0, until = SONG): Trace {
  const sungNotes = inKey(notes, key)
  const recorder = new TraceRecorder()
  const keeper = new ScoreKeeper(sungNotes)
  for (let frame = 0; frame / 60 < until; frame++) {
    const time = frame / 60
    const index = keeper.noteAt(time)
    const off = index < 0 ? null : voice(sungNotes[index], time, frame)
    recorder.push(time, index < 0 || off == null ? null : sungNotes[index].p + off)
  }
  return recorder.finish()!
}
const person = (note: Note, time: number, frame: number) => (noise(note.t) - 0.5) * 0.6 + 0.25 * Math.sin(time * 2 * Math.PI * 5.5) + (noise(frame) - 0.5) * 0.1
/** Someone who is off the note for the first part of each one. */
const worse = (note: Note, time: number, frame: number) => (time - (note.t % 1000) < 0.3 ? 4 : person(note, time, frame))

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
const ticketFor = async (chartId: string) => ((await (await fetch(`${origin}/tickets`, { method: 'POST', body: JSON.stringify({ chartId }) })).json()) as { ticket: string }).ticket
const publish = (token: string | null, body: unknown) => fetch(`${origin}/scores`, { method: 'POST', headers: token ? bearer(token) : {}, body: JSON.stringify(body) })
const wait = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000))
let asks = 0
const boardOf = async (query = '') => parseBoard(await (await fetch(`${origin}/scores/${VIDEO}?${query}${query ? '&' : ''}n=${++asks}`)).json())

try {
  const mika = await appSession(origin, standIn, 'github', '1001')
  const ken = await appSession(origin, standIn, 'github', '2002')
  const chart = await toChart({ lines: [], notes, span: null }, VIDEO, SONG, false)
  const shared = (await (await fetch(`${origin}/charts`, { method: 'POST', headers: bearer(mika.token), body: JSON.stringify(chart) })).json()) as { id: string }
  const chartId = shared.id

  check('a board with nothing on it is empty, not an error', (await boardOf()).entries.length === 0)
  check('a ticket needs a real chart', (await fetch(`${origin}/tickets`, { method: 'POST', body: JSON.stringify({ chartId: '00000000-0000-4000-8000-000000000000' }) })).status === 404)

  // ---- tickets are asked for as the song starts: several at once here, for the runs below
  const [rushed, forMika, forKen, forFake, forSteady, forShort, forSilent, forReplay, forCrossSite, forSecond] = await Promise.all(Array.from({ length: 10 }, () => ticketFor(chartId)))
  check('a ticket is a random token, and only its fingerprint is kept', /^[A-Za-z0-9_-]{43}$/.test(forMika) && !JSON.stringify(relay.sql('select * from ticket')).includes(forMika))
  const good = { chartId, key: 0, mode: 'hard', singer: 'Mika', trace: sing(person) }

  const early = await publish(mika.token, { ...good, ticket: rushed })
  check('a score cannot be made faster than the song can be sung', early.status === 400 && ((await early.json()) as { why: string }).why === 'ticket')
  console.log('       (waiting for the song to be sung)')
  await wait(SONG + 1)
  check('and the ticket was spent by the attempt', (await publish(mika.token, { ...good, ticket: rushed })).status === 400)

  // ---- publishing
  check('publishing needs a sign-in', (await publish(null, { ...good, ticket: forMika })).status === 401)
  check('and cannot be done from another site with a phone’s cookie', (await fetch(`${origin}/scores`, { method: 'POST', headers: { Cookie: `__Host-session=${mika.token}`, Origin: 'https://evil.example' }, body: JSON.stringify({ ...good, ticket: forCrossSite }) })).status === 403)
  const first = await publish(mika.token, { ...good, ticket: forMika, score: 1, claimed: 'anything' })
  const placed = (await first.json()) as { id: string; score: number; best: boolean }
  const own = rescore(inKey(notes, 0), 'hard', good.trace)!.summary.score
  check('a sung-through run with its ticket is published', first.status === 201 && placed.best)
  check('the score is the relay’s own working-out, not a number the app sent', Math.abs(placed.score - own) < 0.06 && placed.score > 50)
  check('a ticket works once', (await publish(mika.token, { ...good, ticket: forMika })).status === 400)
  check('without a ticket nothing is published', (await publish(mika.token, { ...good, ticket: 'x'.repeat(43) })).status === 400 && (await publish(mika.token, good)).status === 400)

  const kens = await publish(ken.token, { chartId, key: 3, mode: 'easy', singer: 'Ken', trace: sing(worse, 3), ticket: forKen })
  const kenPlaced = (await kens.json()) as { id: string; score: number }
  check('someone else sings it in another key and mode', kens.status === 201 && kenPlaced.score > 20 && kenPlaced.score < placed.score)

  // ---- what is refused
  const fake = await publish(ken.token, { ...good, singer: 'Robot', trace: sing(() => 0), ticket: forFake })
  check('the chart’s own notes sent back as a performance are refused', fake.status === 400 && ((await fake.json()) as { why: string }).why === 'not sung')
  check('so is a line that never wavers', (await publish(ken.token, { ...good, singer: 'Robot', trace: sing(() => 0.3), ticket: forSteady })).status === 400)
  const short = await publish(ken.token, { ...good, singer: 'Ken', trace: sing(person, 0, 4), ticket: forShort })
  check('a run that stopped early is refused', short.status === 400 && ((await short.json()) as { why: string }).why === 'partial')
  check('so is silence', (await publish(ken.token, { ...good, singer: 'Ken', trace: sing(() => null), ticket: forSilent })).status === 400)
  check('and something that is not a score at all', (await publish(ken.token, { hello: 'world' })).status === 400 && (await publish(ken.token, { ...good, ticket: forSecond, key: 40 })).status === 400)

  // ---- the board, for anyone
  const board = await boardOf(`chart=${chartId}`)
  check('the board lists both, best first, with no sign-in', board.chart?.id === chartId && board.entries.map((entry) => entry.singer).join() === 'Mika,Ken' && board.entries[1].mode === 'easy' && board.entries[1].key === 3)
  check('with no chart named, it is the board of the chart people sing', (await boardOf()).chart?.id === chartId)
  const stored = JSON.stringify(relay.sql('select * from score'))
  check('what is kept is a trace, a name and a score: nothing that was not asked for', !stored.includes('claimed') && !stored.includes('anything'))

  // ---- a better run replaces, a worse one does not
  const second = await ticketFor(chartId)
  const third = await ticketFor(chartId)
  console.log('       (waiting for the song to be sung again)')
  await wait(SONG + 1)
  const lower = (await (await publish(mika.token, { ...good, mode: 'hard', trace: sing(worse), ticket: second })).json()) as { best: boolean; standing: number; score: number }
  check('a worse run changes nothing', lower.best === false && lower.standing === placed.score && lower.score < placed.score && (await boardOf()).entries.length === 2)
  const another = await publish(mika.token, { ...good, singer: 'Little sister', trace: sing(person), ticket: third })
  check('one account can publish for another singer’s name', another.status === 201 && (await boardOf()).entries.length === 3)

  // ---- the replay, for anyone
  const replayed = parseReplay(await (await fetch(`${origin}/scores/replay/${placed.id}`)).json())
  check('a replay has the singer’s line and the notes it was sung against', replayed != null && replayed.notes.length === notes.length && readings(replayed.trace)!.length === readings(good.trace)!.length && replayed.entry.singer === 'Mika')
  check('and carries no words: a chart has none to give', !JSON.stringify(replayed).includes('lyrics'))
  check('a made-up score id is not found', (await fetch(`${origin}/scores/replay/00000000-0000-4000-8000-000000000000`)).status === 404 && (await fetch(`${origin}/scores/replay/x'--`)).status === 404)

  // ---- taking a score off, and what removes scores
  check('only its owner can take a score off the board', (await fetch(`${origin}/scores/${kenPlaced.id}`, { method: 'DELETE', headers: bearer(mika.token) })).status === 404)
  check('the owner can', (await fetch(`${origin}/scores/${kenPlaced.id}`, { method: 'DELETE', headers: bearer(ken.token) })).status === 200 && (await boardOf()).entries.length === 2)
  await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(mika.token) })
  check('deleting an account removes its scores and their traces', (relay.sql(`select count(*) as n from score where account_id = '${mika.account.id}'`) as { n: number }[])[0].n === 0 && (await boardOf()).entries.length === 0)
  const lastTicket = await ticketFor(chartId)
  relay.sql(takedownSql(VIDEO))
  check('a takedown hides the board and its replays with the chart', (await boardOf()).chart === null && (await fetch(`${origin}/tickets`, { method: 'POST', body: JSON.stringify({ chartId }) })).status === 404)
  void lastTicket
  void forReplay

  // ---- limits
  let refused = 0
  for (let tries = 0; tries < 70; tries++) if ((await fetch(`${origin}/tickets`, { method: 'POST', body: JSON.stringify({ chartId }) })).status === 429) refused++
  check('asking for tickets is rate-limited', refused > 0)
} finally {
  relay.stop()
}
done()
