/**
 * Sharing charts, end to end, on this machine: the relay under
 * `wrangler dev --local` with a throwaway database and the stand-in sign-in.
 *
 *   bun cloud/test/charts.e2e.ts
 */
import { parseChart, toChart } from '../../src/shared/chart'
import { chartPath } from '../../src/shared/chartQuery'
import { metaOf } from '../../src/shared/chartShare'
import type { SongEdit } from '../../src/shared/edit'
import { takedownSql } from '../../src/shared/takedown'
import { check, done, startRelay } from './harness'
import { appSession, startStandIn } from './standin'

const standIn = await startStandIn()
const relay = await startRelay({ migrations: ['0001_charts.sql', '0002_accounts.sql', '0003_chart_sharing.sql'], vars: standIn.vars })
const { origin } = relay

const VIDEO = 'dQw4w9WgXcQ'
const OTHER = 'aaaaaaaaaaa'
const song = (shift = 0): SongEdit => ({
  lines: [
    { start: 1, end: 4, words: [{ t: 1, d: 1, text: 'never ' }, { t: 2, d: 2, text: 'gonna' }] },
    { start: 5, end: 8, words: [{ t: 5, d: 3, text: 'give' }] },
  ],
  notes: Array.from({ length: 12 }, (_, index) => ({ t: 1 + index * 0.5 + shift, d: 0.4, p: 60 + (index % 5) })),
  span: { start: 0.5, end: 9 },
})
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
const share = (token: string | null, body: unknown) => fetch(`${origin}/charts`, { method: 'POST', headers: token ? bearer(token) : {}, body: typeof body === 'string' ? body : JSON.stringify(body) })
const report = (token: string, id: string, good: boolean) => fetch(`${origin}/charts/${id}/report`, { method: 'POST', headers: bearer(token), body: JSON.stringify({ good }) })
/** Asked with a different length each time so the five-minute cache never answers for the relay. */
let asks = 0
const best = async (video = VIDEO) => {
  const response = await fetch(`${origin}${chartPath(video, 10 + ++asks / 100)}`)
  return response.ok ? ((await response.json()) as Record<string, unknown>) : null
}

try {
  const mika = await appSession(origin, standIn, 'github', '1001')
  const ken = await appSession(origin, standIn, 'github', '2002')
  // One after another: the stand-in signs in whoever it was last told to.
  const voters = [await appSession(origin, standIn, 'google', '3003'), await appSession(origin, standIn, 'google', '4004'), await appSession(origin, standIn, 'google', '5005')]
  await fetch(`${origin}/account`, { method: 'PATCH', headers: bearer(mika.token), body: JSON.stringify({ nickname: 'Mika' }) })

  // ---- sharing
  check('there is no chart to begin with', (await best()) === null)
  const first = await toChart(song(), VIDEO, 10, true)
  check('sharing needs a sign-in', (await share(null, first)).status === 401)
  const shared = await share(mika.token, { ...first, lyricsText: 'never gonna give', audio: 'AAAA' })
  const one = (await shared.json()) as { id: string; version: number }
  check('a signed-in user can share a chart', shared.status === 201 && one.version === 1)
  const served = await best()
  check('it is handed out with its id, version and the sharer’s nickname', JSON.stringify(metaOf(served)) === JSON.stringify({ id: one.id, version: 1, author: 'Mika' }))
  check('and is still the chart an older app expects', JSON.stringify(parseChart(served)) === JSON.stringify(first))
  const stored = JSON.stringify(relay.sql('select * from chart'))
  check('no word of the song, and nothing extra that was sent, is stored', !/never|gonna|give|lyricsText|AAAA/.test(stored))
  const again = (await (await share(mika.token, first)).json()) as { id: string; already?: boolean }
  check('the same chart shared twice is stored once', again.id === one.id && again.already === true)

  const pitchOnly = await toChart(song(0.1), VIDEO, 10, false)
  const two = (await (await share(ken.token, pitchOnly)).json()) as { id: string; version: number }
  check('another person’s chart for the same video is the next version', two.version === 2)
  check('a song whose words were transcribed shares only its pitch map', (relay.sql(`select body from chart where id = '${two.id}'`) as { body: string }[])[0].body.includes('"lyrics":null'))
  check('with no opinions yet, the newest version is the one handed out', metaOf(await best())?.id === two.id)

  // ---- what is refused
  check('something that is not a chart is refused', (await share(mika.token, { hello: 'world' })).status === 400 && (await share(mika.token, 'not json')).status === 400)
  check('a chart with hardly any notes is refused', (await share(mika.token, { ...first, notes: first.notes.slice(0, 2) })).status === 400)
  check('readings that are not kana are refused', (await share(mika.token, { ...first, lyrics: { ...first.lyrics!, lines: [{ ...first.lyrics!.lines[0], r: [[0, 2, 'words here']] }, first.lyrics!.lines[1]] } })).status === 400)
  check('a huge upload is refused', (await share(mika.token, JSON.stringify({ ...first, pad: 'x'.repeat(1_600_000) }))).status === 413)
  check('a phone’s cookie cannot share from another site', (await fetch(`${origin}/charts`, { method: 'POST', headers: { Cookie: `__Host-session=${mika.token}`, Origin: 'https://evil.example' }, body: JSON.stringify(first) })).status === 403)

  // ---- opinions
  check('you cannot rate your own chart', (await report(ken.token, two.id, true)).status === 403)
  check('a report needs an answer', (await fetch(`${origin}/charts/${two.id}/report`, { method: 'POST', headers: bearer(mika.token), body: '{}' })).status === 400)
  await report(voters[0].token, one.id, true)
  check('a chart people call good is handed out ahead of a newer one', metaOf(await best())?.id === one.id)
  await report(voters[0].token, one.id, true)
  check('one account, one opinion', (relay.sql(`select good, bad from chart where id = '${one.id}'`) as { good: number; bad: number }[])[0].good === 1)
  await report(voters[0].token, one.id, false)
  const changed = (relay.sql(`select good, bad from chart where id = '${one.id}'`) as { good: number; bad: number }[])[0]
  check('which can be changed', changed.good === 0 && changed.bad === 1)
  for (const voter of voters) await report(voter.token, two.id, false)
  check('a chart three people call bad is no longer handed out', metaOf(await best())?.id === one.id)
  check('a made-up chart id is not found', (await report(mika.token, '00000000-0000-4000-8000-000000000000', true)).status === 404 && (await report(mika.token, "x'--", true)).status === 404)

  // ---- withdrawing
  check('only the sharer can withdraw a chart', (await fetch(`${origin}/charts/${one.id}`, { method: 'DELETE', headers: bearer(ken.token) })).status === 403)
  check('the sharer can', (await fetch(`${origin}/charts/${one.id}`, { method: 'DELETE', headers: bearer(mika.token) })).status === 200 && (await best()) === null)

  // ---- deleting an account
  const third = (await (await share(mika.token, await toChart(song(0.2), VIDEO, 10, true))).json()) as { id: string }
  await report(voters[1].token, third.id, true)
  await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(voters[1].token) })
  check('deleting an account takes its opinions with it', (relay.sql(`select good from chart where id = '${third.id}'`) as { good: number }[])[0].good === 0 && (relay.sql(`select count(*) as n from chart_report where account_id = '${voters[1].account.id}'`) as { n: number }[])[0].n === 0)
  check('deleting the sharer’s account works', (await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(mika.token) })).status === 200)
  const orphan = await best()
  check('and leaves the chart, with nobody’s name on it', metaOf(orphan)?.id === third.id && metaOf(orphan)?.author === null && (relay.sql(`select author_id from chart where id = '${third.id}'`) as { author_id: string | null }[])[0].author_id === null)

  // ---- a takedown, from the command line
  await share(ken.token, await toChart(song(0.3), OTHER, 10, true))
  relay.sql(takedownSql(VIDEO, { note: 'test' }))
  check('a takedown removes every chart for the video in one step', (await best()) === null && (relay.sql(`select count(*) as n from chart where video_id = '${VIDEO}' and removed_at is null`) as { n: number }[])[0].n === 0)
  check('and no new one is accepted for it', (await share(ken.token, await toChart(song(0.4), VIDEO, 10, true))).status === 451)
  check('other videos are untouched', (await best(OTHER)) !== null)
  // Even a chart that somehow stayed live (added by hand, say) is not handed out while the ban stands.
  relay.sql(`update chart set removed_at = null where video_id = '${VIDEO}'`)
  check('the ban holds where charts are handed out, too', (await best()) === null)
  relay.sql(`update chart set removed_at = '2027-01-01' where video_id = '${VIDEO}'`)
  relay.sql(takedownSql(VIDEO, { undo: true }))
  check('lifting it lets charts be shared again', (await share(ken.token, await toChart(song(0.4), VIDEO, 10, true))).status === 201)

  // ---- limits
  let refused = 0
  for (let tries = 0; tries < 12; tries++) if ((await share(ken.token, await toChart(song(1 + tries / 10), OTHER, 10, true))).status === 429) refused++
  check('sharing is rate-limited', refused > 0)
  // Deleting the account and signing in again is no way round the limit.
  await fetch(`${origin}/account`, { method: 'DELETE', headers: bearer(ken.token) })
  const kenAgain = await appSession(origin, standIn, 'github', '2002')
  check('the limit survives deleting the account and making it again', kenAgain.account.id !== ken.account.id && (await share(kenAgain.token, await toChart(song(3), OTHER, 10, true))).status === 429)
} finally {
  relay.stop()
}
done()
