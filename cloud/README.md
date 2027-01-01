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
