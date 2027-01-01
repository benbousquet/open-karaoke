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

The relay also answers `GET /charts/<video id>?seconds=<length>` with the best
shared chart for that YouTube video, for a recording of that length: someone's
fine-tuned lyric timings and pitch map (`../src/shared/chart.ts`). A chart
holds no lyric text, audio or video. The app asks only when **Shared charts**
is switched on in Settings.

Charts live in the same D1 database as accounts ("Switching it on", below),
which is not made yet; until it is, every lookup answers "no chart".
Charts cannot be uploaded from the app yet. To add one by hand:

```bash
bun scripts/chart/export.ts "<song>.uta" --sql > chart.sql
```

then, in this folder, `bunx wrangler d1 execute open-karaoke --remote --file chart.sql`.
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
account must be added there too. To remove an account by hand:

```bash
bunx wrangler d1 execute open-karaoke --remote --command "delete from account where id = '<id>'"
```

(sessions go with it).
