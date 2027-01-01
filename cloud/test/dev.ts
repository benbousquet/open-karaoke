/**
 * The relay on this machine with accounts switched on and a stand-in for the
 * sign-in providers, so signing in can be tried by hand with no real
 * credentials and nothing deployed:
 *
 *   bun cloud/test/dev.ts
 *
 * then, in another terminal, start the app against it:
 *
 *   UTABAKO_RELAY=http://127.0.0.1:8787 bun run dev
 *
 * "Signing in" with any provider succeeds at once, as the same made-up person.
 * The database is thrown away when this stops (Ctrl+C).
 *
 * Restart this after rebuilding the app while phones are connected: the build
 * rewrites the remote's page, and `wrangler dev` can then stop answering while
 * it waits to reload behind a phone's open connection. (Seen here three times;
 * it is how the local runner reloads, not something the deployed relay does.)
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { startRelay } from './harness'
import { startStandIn } from './standin'

const standIn = await startStandIn()
const migrations = readdirSync(path.resolve(import.meta.dir, '../migrations')).filter((file) => file.endsWith('.sql')).sort()
const relay = await startRelay({ migrations, vars: standIn.vars, port: Number(process.env.PORT ?? 8787) })
console.log(`The relay is at ${relay.origin}, signing in against a stand-in at ${standIn.origin}.`)
console.log(`Start the app with:  UTABAKO_RELAY=${relay.origin} bun run dev`)
const stop = (): never => {
  relay.stop()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
await new Promise(() => undefined)
