# The relay

A small Cloudflare Worker that lets a phone reach Open Karaoke from any
network. The app keeps one WebSocket open to it; each phone request is handed
to the app and the answer handed back. It reads none of what it carries and
keeps nothing.

| File | What it is |
|---|---|
| `src/index.ts` | The Worker, and the `Party` Durable Object: one per party |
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

Charts live in a D1 database, which is not made yet; until it is, every lookup
answers "no chart". To switch it on, follow the note in `wrangler.jsonc`
(create the database, run `migrations/0001_charts.sql`, add the binding).
Charts cannot be uploaded from the app yet. To add one by hand:

```bash
bun scripts/chart/export.ts "<song>.uta" --sql > chart.sql
```

then, in this folder, `bunx wrangler d1 execute open-karaoke-charts --remote --file chart.sql`.
