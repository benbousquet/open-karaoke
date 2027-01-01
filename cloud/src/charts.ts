/**
 * Shared charts on the relay.
 *
 *   GET    /charts/<video id>?seconds=<length>   the best chart for a recording (anyone)
 *   POST   /charts                               share a chart (signed in)
 *   POST   /charts/<chart id>/report             say a chart is good or bad (signed in)
 *   DELETE /charts/<chart id>                    withdraw a chart you shared (signed in)
 *
 * A chart holds timings, notes and a fingerprint of the lyrics it was timed
 * against: no words, no audio, no video. What is stored is never what was
 * sent but what `acceptChart` rebuilt from it, piece by checked piece.
 *
 * Taking down every chart for a video is one step, done by whoever runs the
 * relay from the command line (scripts/chart/takedown.ts); there is no route for it.
 */
import { sha256Hex } from '../../src/shared/account'
import { SAME_LENGTH } from '../../src/shared/chart'
import { chartQuery } from '../../src/shared/chartQuery'
import { acceptChart, CHART_LIMITS, HIDDEN_AT, isChartId, MAX_CHART_BYTES, withMeta } from '../../src/shared/chartShare'
import { ownRequest, sessionOf, within, type AccountEnv } from './accounts'
import { json, limited, text } from './http'

const tooMany = () => json(429, { error: 'Too many requests. Try again in a little while.' }, { 'Retry-After': '60' })

export async function charts(request: Request, url: URL, env: AccountEnv): Promise<Response> {
  const parts = url.pathname.split('/').filter(Boolean)
  if (request.method === 'GET' && parts.length === 2) return lookUp(url, env)
  if (request.method === 'GET') return text(404, 'Not found')

  const share = request.method === 'POST' && parts.length === 1
  const report = request.method === 'POST' && parts.length === 3 && parts[2] === 'report' && isChartId(parts[1])
  const withdraw = request.method === 'DELETE' && parts.length === 2 && isChartId(parts[1])
  if (!share && !report && !withdraw) return text(request.method === 'POST' || request.method === 'DELETE' ? 404 : 405, 'Not found')

  const db = env.DB
  if (!db) return json(503, { error: 'Sharing is not switched on yet.' })
  const now = Date.now()
  const session = await sessionOf(request, env, now)
  if (!session) return json(401, { error: 'Sign in to do that.' })
  if (!ownRequest(request, url, env, session)) return json(403, { error: 'Not allowed from here' })
  const me = session.account.id
  const counted = session.limitKey

  if (share) {
    if (!(await within(db, CHART_LIMITS.upload, counted, now))) return tooMany()
    const sent = await limited(request, MAX_CHART_BYTES)
    if (sent === false) return json(413, { error: 'That chart is too large.' })
    let value: unknown
    try {
      value = JSON.parse(sent)
    } catch {
      return json(400, { error: 'That is not a chart.' })
    }
    const accepted = acceptChart(value)
    if ('refused' in accepted) return json(400, { error: `That chart cannot be shared (${accepted.refused}).` })
    const { chart } = accepted
    // Stored as rebuilt, never as sent.
    const body = JSON.stringify(chart)
    const hash = await sha256Hex(body)
    const same = await db.prepare('select id, version from chart where author_id = ?1 and body_hash = ?2 and removed_at is null and not exists (select 1 from takedown t where t.video_id = chart.video_id)').bind(me, hash).first<{ id: string; version: number }>()
    if (same) return json(200, { id: same.id, version: same.version, already: true })
    const id = crypto.randomUUID()
    // One statement does it all: the version is one more than the newest for this video, and the
    // row is only added if the video has not been taken down, so a takedown cannot be raced.
    const added = await db
      .prepare(
        `insert into chart (id, video_id, audio_seconds, version, body, body_hash, author_id, created_at)
         select ?1, ?2, ?3, (select coalesce(max(version), 0) + 1 from chart where video_id = ?2), ?4, ?5, ?6, ?7
         where not exists (select 1 from takedown where video_id = ?2) returning version`,
      )
      .bind(id, chart.videoId, chart.audioSeconds, body, hash, me, new Date(now).toISOString())
      .first<{ version: number }>()
    if (!added) return json(451, { error: 'Charts for this video are not accepted.' })
    return json(201, { id, version: added.version })
  }

  const id = parts[1]
  const found = await db.prepare('select author_id from chart where id = ?1 and removed_at is null').bind(id).first<{ author_id: string | null }>()
  if (!found) return json(404, { error: 'No such chart.' })

  if (withdraw) {
    if (found.author_id !== me) return json(403, { error: 'Only the person who shared a chart can withdraw it.' })
    if (!(await within(db, CHART_LIMITS.upload, counted, now))) return tooMany()
    await db.prepare('update chart set removed_at = ?1 where id = ?2').bind(new Date(now).toISOString(), id).run()
    return json(200, { ok: true })
  }

  // A report: one opinion per account, which can be changed.
  if (found.author_id === me) return json(403, { error: 'This is your own chart.' })
  if (!(await within(db, CHART_LIMITS.report, counted, now))) return tooMany()
  let good: unknown
  try {
    good = (JSON.parse((await limited(request, 256)) || '{}') as { good?: unknown }).good
  } catch {
    good = undefined
  }
  if (typeof good !== 'boolean') return json(400, { error: 'Say whether it is good or not.' })
  await db.batch([
    db.prepare('insert into chart_report (chart_id, account_id, good, created_at) values (?1, ?2, ?3, ?4) on conflict (chart_id, account_id) do update set good = excluded.good').bind(id, me, good ? 1 : 0, new Date(now).toISOString()),
    recount(db, 'id = ?1').bind(id),
  ])
  return json(200, { ok: true })
}

/** Make a chart's counts again from the opinions held about it. `where` picks the charts. */
export const recount = (db: D1Database, where: string): D1PreparedStatement =>
  db.prepare(`update chart set good = (select count(*) from chart_report r where r.chart_id = chart.id and r.good = 1), bad = (select count(*) from chart_report r where r.chart_id = chart.id and r.good = 0) where ${where}`)

/**
 * The best shared chart for a video, for a recording of the given length.
 * Anyone may ask; nothing about who asked is kept.
 */
async function lookUp(url: URL, env: AccountEnv): Promise<Response> {
  const asked = chartQuery(url.pathname, url.search)
  if (!asked) return text(400, 'Bad request')
  const headers = { 'Cache-Control': 'public, max-age=300' }
  // No database yet (see cloud/README.md): no chart.
  const found = await env.DB?.prepare(
    `select c.id, c.version, c.body, a.nickname from chart c left join account a on a.id = c.author_id
     where c.video_id = ?1 and c.removed_at is null and abs(c.audio_seconds - ?2) <= ?3 and c.good - c.bad > ?4
       and not exists (select 1 from takedown t where t.video_id = c.video_id)
     order by (c.good - c.bad) desc, c.version desc, c.created_at desc limit 1`,
  )
    .bind(asked.videoId, asked.seconds, SAME_LENGTH, HIDDEN_AT)
    .first<{ id: string; version: number; body: string; nickname: string | null }>()
  if (!found) return json(404, { error: 'No chart' }, headers)
  return new Response(withMeta(found.body, { id: found.id, version: found.version, author: found.nickname }), {
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; sandbox; frame-ancestors 'none'" },
  })
}
