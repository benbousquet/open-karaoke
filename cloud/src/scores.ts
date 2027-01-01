/**
 * Public scores on the relay.
 *
 *   POST   /tickets                   a start ticket for a song about to be sung (anyone)
 *   POST   /scores                    publish a score: a trace and its ticket (signed in)
 *   GET    /scores/<video id>         the board for a video's chart (anyone)
 *   GET    /scores/replay/<score id>  one score's trace and the notes it was sung against (anyone)
 *   DELETE /scores/<score id>         take your own score off the board (signed in)
 *
 * What is published is a pitch trace: numbers, no sound. The relay never
 * takes the app's word for a score. It works it out from the trace with the
 * code the app itself scores with (src/shared/scoring.ts, through `rescore`),
 * against the exact chart the singer had, and records that.
 *
 * The board is for fun, so cheating is discouraged, not made impossible: a
 * ticket shows the song's length really passed, a trace that sits exactly on
 * the notes is refused, and every score has a replay anyone can look at.
 */
import { randomToken, sha256Hex, TOKEN, networkOf } from '../../src/shared/account'
import { parseChart, VIDEO_ID } from '../../src/shared/chart'
import { isChartId } from '../../src/shared/chartShare'
import { BOARD_PLACES, MAX_SUBMISSION_BYTES, parseSubmission, SCORE_LIMITS, ticketProblem, TICKET_SPARE, type Board, type BoardEntry, type Replay } from '../../src/shared/publicScore'
import type { ScoringMode } from '../../src/shared/scoring'
import { inKey, looksSung, MAX_TRACE_SLOTS, rescore, TRACE_STEP, type Trace } from '../../src/shared/trace'
import { ownRequest, sessionOf, within, type AccountEnv } from './accounts'
import { json, jsonBody, limited, text } from './http'

const tooMany = () => json(429, { error: 'Too many requests. Try again in a little while.' }, { 'Retry-After': '60' })
/** A chart that is still shared: not withdrawn, and not for a video that has been taken down. */
const LIVE = 'c.removed_at is null and not exists (select 1 from takedown t where t.video_id = c.video_id)'

interface Row {
  id: string
  singer: string
  score: number
  mode: ScoringMode
  key_shift: number
  sung_at: string
}
const entryOf = (row: Row): BoardEntry => ({ id: row.id, singer: row.singer, score: Math.round(row.score * 10) / 10, mode: row.mode, key: row.key_shift, at: row.sung_at })

export async function scores(request: Request, url: URL, env: AccountEnv): Promise<Response> {
  const parts = url.pathname.split('/').filter(Boolean)
  const { method } = request
  const db = env.DB
  if (!db) return method === 'GET' ? json(404, { error: 'No scores' }) : json(503, { error: 'Public scores are not switched on yet.' })
  const now = Date.now()

  // ---- a start ticket
  if (parts[0] === 'tickets') {
    if (method !== 'POST' || parts.length !== 1) return text(405, 'Method not allowed')
    const who = (await sha256Hex(`address:${networkOf(request.headers.get('CF-Connecting-IP') ?? 'unknown')}`)).slice(0, 24)
    if (!(await within(db, SCORE_LIMITS.ticket, who, now))) return tooMany()
    const chartId = (await jsonBody(request, 512))?.chartId
    if (!isChartId(chartId)) return json(400, { error: 'Bad request' })
    if (!(await db.prepare(`select 1 from chart c where c.id = ?1 and ${LIVE}`).bind(chartId).first())) return json(404, { error: 'No such chart.' })
    const ticket = randomToken()
    // Good for the longest song there can be, and the time allowed afterwards to decide.
    const lasts = MAX_TRACE_SLOTS * TRACE_STEP + TICKET_SPARE
    await db.prepare('insert into ticket (id_hash, chart_id, issued_at, expires_at) values (?1, ?2, ?3, ?4)').bind(await sha256Hex(ticket), chartId, now, Math.floor(now / 1000) + lasts).run()
    return json(201, { ticket })
  }

  // ---- reading: anyone
  if (method === 'GET') {
    if (parts.length === 3 && parts[1] === 'replay' && isChartId(parts[2])) return replay(db, parts[2])
    if (parts.length === 2 && VIDEO_ID.test(parts[1])) return board(db, parts[1], url.searchParams.get('chart'))
    return json(404, { error: 'Not found' })
  }

  // ---- writing: signed in
  const publish = method === 'POST' && parts.length === 1
  const remove = method === 'DELETE' && parts.length === 2 && isChartId(parts[1])
  if (!publish && !remove) return text(405, 'Method not allowed')
  const session = await sessionOf(request, env, now)
  if (!session) return json(401, { error: 'Sign in to do that.' })
  if (!ownRequest(request, url, env, session)) return json(403, { error: 'Not allowed from here' })
  if (!(await within(db, SCORE_LIMITS.publish, session.limitKey, now))) return tooMany()
  const me = session.account.id

  if (remove) {
    const gone = await db.prepare('delete from score where id = ?1 and account_id = ?2 returning id').bind(parts[1], me).first()
    return gone ? json(200, { ok: true }) : json(404, { error: 'No such score of yours.' })
  }

  const sent = await limited(request, MAX_SUBMISSION_BYTES)
  if (sent === false) return json(413, { error: 'That is too large.' })
  let value: unknown
  try {
    value = JSON.parse(sent)
  } catch {
    value = null
  }
  const submission = parseSubmission(value)
  if (!submission) return json(400, { error: 'That is not a score.' })

  // The ticket is spent by being looked at, whatever happens next.
  const ticket = TOKEN.test(submission.ticket)
    ? await db.prepare('delete from ticket where id_hash = ?1 returning chart_id, issued_at').bind(await sha256Hex(submission.ticket)).first<{ chart_id: string; issued_at: number }>()
    : null
  if (!ticket || ticket.chart_id !== submission.chartId) return json(400, { error: 'This run has no start ticket, or it was used already.', why: 'ticket' })
  const timing = ticketProblem(ticket.issued_at, now, submission.trace)
  if (timing) return json(400, { error: timing === 'too soon' ? 'That was quicker than the song can be sung.' : 'That run was too long ago to publish.', why: 'ticket' })

  const chart = await db.prepare(`select c.body from chart c where c.id = ?1 and ${LIVE}`).bind(submission.chartId).first<{ body: string }>()
  let stored = null
  try {
    stored = chart ? parseChart(JSON.parse(chart.body)) : null
  } catch {
    stored = null
  }
  if (!stored) return json(404, { error: 'The chart this was sung against is no longer shared.', why: 'chart' })

  // The relay's own result, from the trace, against that chart in the singer's key.
  const notes = inKey(stored.notes.map(([t, d, p]) => ({ t, d, p })), submission.key)
  const result = rescore(notes, submission.mode, submission.trace)
  if (!result || !result.full) return json(400, { error: 'Only a song sung all the way through goes on the board.', why: 'partial' })
  if (result.summary.score <= 0) return json(400, { error: 'There was no singing to score.', why: 'silent' })
  const fake = looksSung(notes, submission.trace)
  if (fake) return json(400, { error: `That does not look like singing (${fake}).`, why: 'not sung' })

  const id = crypto.randomUUID()
  const { score, notesHit, notesTotal } = result.summary
  // One place per singer, chart and mode: a better run takes it, a worse one changes nothing.
  const placed = await db
    .prepare(
      `insert into score (id, account_id, chart_id, singer, score, mode, key_shift, notes_hit, notes_total, trace, sung_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       on conflict (account_id, chart_id, mode, singer) do update set score = excluded.score, key_shift = excluded.key_shift, notes_hit = excluded.notes_hit, notes_total = excluded.notes_total, trace = excluded.trace, sung_at = excluded.sung_at
       where excluded.score > score.score returning id`,
    )
    .bind(id, me, submission.chartId, submission.singer, score, submission.mode, submission.key, notesHit, notesTotal, JSON.stringify(submission.trace), new Date(now).toISOString())
    .first<{ id: string }>()
  const rounded = Math.round(score * 10) / 10
  if (placed) return json(201, { id: placed.id, score: rounded, best: true })
  const kept = await db.prepare('select id, score from score where account_id = ?1 and chart_id = ?2 and mode = ?3 and singer = ?4').bind(me, submission.chartId, submission.mode, submission.singer).first<{ id: string; score: number }>()
  return json(200, { id: kept?.id ?? id, score: rounded, best: false, standing: kept ? Math.round(kept.score * 10) / 10 : rounded })
}

/** The board for a video: for the chart asked for, or else the shared chart with the most scores. */
async function board(db: D1Database, videoId: string, asked: string | null): Promise<Response> {
  const headers = { 'Cache-Control': 'public, max-age=30' }
  const chart = isChartId(asked)
    ? await db.prepare(`select c.id, c.version from chart c where c.id = ?1 and c.video_id = ?2 and ${LIVE}`).bind(asked, videoId).first<{ id: string; version: number }>()
    : await db
        .prepare(`select c.id, c.version from chart c where c.video_id = ?1 and ${LIVE} order by (select count(*) from score s where s.chart_id = c.id) desc, (c.good - c.bad) desc, c.version desc limit 1`)
        .bind(videoId)
        .first<{ id: string; version: number }>()
  if (!chart) return json(200, { chart: null, entries: [] } satisfies Board, headers)
  const rows = await db.prepare('select id, singer, score, mode, key_shift, sung_at from score where chart_id = ?1 order by score desc, sung_at asc limit ?2').bind(chart.id, BOARD_PLACES).all<Row>()
  return json(200, { chart, entries: rows.results.map(entryOf) } satisfies Board, headers)
}

/** One score's replay: the singer's line, and the notes it was sung against. No words: a chart has none. */
async function replay(db: D1Database, id: string): Promise<Response> {
  const row = await db
    .prepare(`select s.id, s.singer, s.score, s.mode, s.key_shift, s.sung_at, s.trace, c.id as chart_id, c.version, c.video_id, c.body from score s join chart c on c.id = s.chart_id where s.id = ?1 and ${LIVE}`)
    .bind(id)
    .first<Row & { trace: string; chart_id: string; version: number; video_id: string; body: string }>()
  if (!row) return json(404, { error: 'No such score.' })
  let found: Replay | null = null
  try {
    const chart = parseChart(JSON.parse(row.body))
    if (chart) found = { entry: entryOf(row), chart: { id: row.chart_id, version: row.version, videoId: row.video_id }, notes: chart.notes, trace: JSON.parse(row.trace) as Trace }
  } catch {
    found = null
  }
  return found ? json(200, found, { 'Cache-Control': 'public, max-age=300' }) : json(404, { error: 'No such score.' })
}
