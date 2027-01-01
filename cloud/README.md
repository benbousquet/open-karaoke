# The relay

A small Cloudflare Worker that lets a phone reach Open Karaoke from any
network. The app keeps one WebSocket open to it; each phone request is handed
to the app and the answer handed back. It reads none of what it carries and
keeps nothing.

| File | What it is |
|---|---|
| `src/index.ts` | The Worker, and the `Party` Durable Object: one per party |
| `src/accounts.ts`, `src/providers.ts` | Accounts: signing in, sessions, the account itself |
| `src/pages.ts` | The privacy policy and the terms, as served at `/privacy` and `/terms` |
| `migrations/` | The database's tables |
| `test/` | End-to-end checks that run on this machine, and a stand-in for the sign-in providers |
| `wrangler.jsonc` | Its Cloudflare settings |
| `../src/shared/relayProtocol.ts` | What the relay and the app say to each other, and which paths may be carried |
| `../src/shared/remotePage.ts` | Puts the remote's page together; the relay serves its own copy |
| `../src/main/relay.ts` | The app's end of the line |

Every party shares the relay's one address, so nothing a party's computer
sends is ever served as a page or a script: answers go out as JSON or as a
picture only, and the page is the relay's own.

```bash
bun run relay:dev
```

runs it on this machine (start the app with `UTABAKO_RELAY=http://127.0.0.1:8787`
to use it), and

```bash
bun run relay:deploy
```

deploys it. Deploying bundles the remote's page as it is in the checkout, so
deploy after changing the remote. `wrangler` writes a `.wrangler` folder here
that names your Cloudflare account; it is ignored by git and must stay so.

## Shared charts

A chart is someone's fine-tuned lyric timings and pitch map for a YouTube
video (`../src/shared/chart.ts`). It holds no lyric text, audio or video: for
the words it has only numbers and a fingerprint, and for readings only kana.
What the relay stores is never what was sent but what it rebuilt from it,
piece by checked piece (`acceptChart` in `../src/shared/chartShare.ts`).

| | Who | |
|---|---|---|
| `GET /charts/<video id>?seconds=<length>` | anyone | The best chart for a recording of that length, with its `id`, `version` and the sharer's nickname |
| `POST /charts` | signed in | Share a chart. It becomes the next version for its video |
| `POST /charts/<id>/report` | signed in | `{ "good": true }` or `false`: one opinion per account, changeable |
| `DELETE /charts/<id>` | its sharer | Withdraw it |

The chart handed out is the one with the best balance of good over bad
reports, then the newest. One with three more "bad" than "good" is no longer
handed out. The app asks for a chart only when **Shared charts** is on, and
shares one only when its owner presses Share in the song editor and agrees to
what the sheet there says will be sent. Songs whose words were transcribed
(not found in the public lyrics database) share only their pitch map.

Charts live in the same D1 database as accounts ("Switching it on", below);
until it exists every lookup answers "no chart" and nothing can be shared.

```bash
bun cloud/test/charts.e2e.ts
```

runs the checks for all of this on this machine.

### Taking a video's charts down

One step removes every chart for a video and stops new ones being accepted
for it:

```bash
bun scripts/chart/takedown.ts <video id or YouTube address> --note "why"
```

It runs on the live database through `wrangler`, so wrangler must be signed
in to the account the relay runs under. `--print` shows the SQL instead of
running it; `--undo` lifts the ban (it does not bring the charts back). A
chart the relay has just handed out may be served from cache for up to five
minutes more. The privacy and terms pages tell people where to write; set
`CONTACT_URL` to the address you want takedown requests sent to.

To add a chart by hand, without an account:

```bash
bun scripts/chart/export.ts "<song>.uta" --sql > chart.sql
```

then, in this folder, `bunx wrangler d1 execute open-karaoke --remote --file chart.sql`.

## Public scores

A public score is a **pitch trace**: the line a singer's voice drew through a
song, one number every fiftieth of a second (`../src/shared/trace.ts`). It is
not a recording and no sound can be got back out of it; no audio is ever sent.
With it go the name to show, the key and the scoring mode.

| | Who | |
|---|---|---|
| `POST /tickets` | anyone | A start ticket for a song about to be sung against a shared chart |
| `POST /scores` | signed in | Publish: the trace and its ticket |
| `GET /scores/<video id>[?chart=<id>]` | anyone | The board for a video's chart, best first |
| `GET /scores/replay/<score id>` | anyone | One score's trace and the notes it was sung against |
| `DELETE /scores/<score id>` | its owner | Take it off the board |

How a score is kept honest (the board is for fun, so cheating is discouraged,
not made impossible):

- **The relay works the score out itself.** The app's own number is never
  sent. The trace is put through the same code the app scores with
  (`ScoreKeeper` in `../src/shared/scoring.ts`, by way of `rescore`), against
  the exact chart version the singer had, in their key.
- **A start ticket** is asked for as the song begins and handed back with the
  trace. The singing the trace covers must fit in the time since: a score
  cannot be made faster than the song can be sung. A ticket is tied to no
  account (nobody need be signed in to start singing), works once, and only
  its SHA-256 is kept.
- **Only a song sung through** goes on the board, and a trace that sits
  exactly on the notes, or never wavers, is refused (`looksSung`).
- **Every score has a replay** anyone can look at: the pitch line over the
  chart's notes.

A board is per chart, so it compares like with like. Each singer has one place
per chart and mode; a better run replaces it. One account can publish under
several singers' names. Scores go when their account is deleted, and are
hidden with their chart when it is withdrawn or its video taken down.

In the app nothing about this happens by itself. **Public scores** in Settings
(off by default) decides whether a ticket is asked for when a song with a
shared chart begins, which names the chart to the relay; publishing is a
button on the results screen, with a sheet that says what is sent. On the
internet remote a signed-in phone is offered its own turn's score, which goes
to its own account: the phone collects the run from the computer and hands it
to the relay itself.

```bash
bun cloud/test/scores.e2e.ts
```

runs the checks on this machine (it sings a ten-second song and really waits
for it).

## Accounts

An account is only needed to publish something. It is a sign-in with GitHub,
Google or Apple, and keeps the provider, the provider's id for the person, a
nickname and the day it was made: no email, no name, no picture (no scope that
would return them is asked for). Sessions are random tokens, kept only as a
SHA-256. The desktop app signs in through the system browser and holds its
session in the operating system's secure store; a phone signs in on the remote's
page and holds it in a cookie only this address reads. `../src/shared/account.ts`
has the rules both sides share; `src/accounts.ts` has the routes.

Accounts are **off until the steps below are done**: with no database the relay
offers no sign-in, and the app and the remote show none. Nothing else changes.

### Try it with nothing set up

```bash
bun cloud/test/dev.ts
```

runs the relay here with a throwaway database and a stand-in for the three
providers that signs anyone in at once. Start the app against it with
`UTABAKO_RELAY=http://127.0.0.1:8787 bun run dev`.

```bash
bun cloud/test/accounts.e2e.ts
```

runs the checks: every sign-in, what is kept, and what must be refused.

### Switching it on

Run these in this folder. `<relay>` is the relay's public address, for example
the `workers.dev` address `wrangler deploy` prints.

1. **The database** (one, for shared charts and accounts).

   ```bash
   bunx wrangler d1 create open-karaoke
   ```

   ```bash
   bunx wrangler d1 execute open-karaoke --remote --file migrations/0001_charts.sql
   ```

   ```bash
   bunx wrangler d1 execute open-karaoke --remote --file migrations/0002_accounts.sql
   ```

   ```bash
   bunx wrangler d1 execute open-karaoke --remote --file migrations/0003_chart_sharing.sql
   ```

   ```bash
   bunx wrangler d1 execute open-karaoke --remote --file migrations/0004_scores.sql
   ```

   Put the id the first command prints into the `d1_databases` line in
   `wrangler.jsonc` and uncomment it. (A database id is not a secret, but it
   does belong to your Cloudflare account; leave it out of a public fork if
   you would rather, by keeping the line in a private copy of the file.)

2. **GitHub.** github.com → Settings → Developer settings → OAuth Apps → New
   OAuth App. Homepage URL: `<relay>`. Authorization callback URL:
   `<relay>/auth/github/callback`. No scopes or permissions to choose. Generate
   a client secret, then:

   ```bash
   bunx wrangler secret put GITHUB_CLIENT_ID
   ```

   ```bash
   bunx wrangler secret put GITHUB_CLIENT_SECRET
   ```

3. **Google.** console.cloud.google.com → APIs & Services → OAuth consent
   screen (External; the only scope is `openid`, which needs no verification
   review), then Credentials → Create credentials → OAuth client ID → Web
   application. Authorised redirect URI: `<relay>/auth/google/callback`. Publish
   the consent screen ("In production"), or only test users can sign in.

   ```bash
   bunx wrangler secret put GOOGLE_CLIENT_ID
   ```

   ```bash
   bunx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

4. **Apple** (optional; needs the paid developer membership). In Certificates,
   Identifiers & Profiles: an App ID with Sign in with Apple enabled; a
   **Services ID** with Sign in with Apple configured for the relay's domain
   and the return URL `<relay>/auth/apple/callback`; and a **Key** with Sign in
   with Apple enabled (download the `.p8` once). Then set `APPLE_CLIENT_ID` (the
   Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` (the
   whole text of the `.p8` file) with `bunx wrangler secret put <name>`.
   Until all four are set, Apple is simply not offered. This path has been run
   against the stand-in only, never against Apple itself.

5. **Deploy**: `bun run relay:deploy`. `<relay>/auth/providers` then lists the
   sign-ins that are set up.

The client ids are set as secrets too, only so that nothing naming your
accounts is written in this repository; they could equally be `vars`.

Two optional settings, as `vars` or secrets: `PUBLIC_ORIGIN`, the relay's
public address if it is not the one requests arrive at (it is what providers
are told to send people back to); and `CONTACT_URL`, an `https:` or `mailto:`
address shown on the privacy and terms pages (the project's issue tracker if
unset). `PROVIDER_ENDPOINTS` is for the checks above and is ignored unless
every address in it is on this machine.

If the relay moves to another address, every callback URL above has to be
changed at the provider to match, and phones have to sign in again (their
cookie belongs to the old address).

### What is limited

Every write is counted in the `rate` table, per account where there is one and
per network address (as a fingerprint, not the address) where there is not;
the limits are `LIMITS` in `../src/shared/account.ts`. A daily cron removes
sessions, unfinished sign-ins and counts that have run out.

### Deleting

`DELETE /account` removes the account and everything under it in one batch
(`deleteAccount` in `src/accounts.ts`). Anything added later that belongs to an
account must be added there too (its scores and their traces are). Charts the account shared are the one thing
that stays, as the terms say: they keep being handed out, with no name on them. To remove an account by hand:

```bash
bunx wrangler d1 execute open-karaoke --remote --command "delete from account where id = '<id>'"
```

(sessions go with it).
