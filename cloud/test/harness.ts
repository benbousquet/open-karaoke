/**
 * Runs the relay on this machine for the end-to-end checks in this folder:
 * `wrangler dev --local` with a throwaway database.
 *
 * The test's settings, its database and wrangler's own `.wrangler` folder all
 * go in a temporary folder outside the repository, so nothing about the test
 * (or about whoever ran it) can end up in git.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const cloud = path.resolve(import.meta.dir, '..')

/** A port nothing is listening on. */
export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

let failures = 0
let checks = 0
export function check(what: string, ok: boolean): void {
  checks++
  if (!ok) failures++
  console.log(`${ok ? '  ok  ' : 'FAILED'} ${what}`)
}
export function done(): never {
  console.log(failures ? `\n${failures} of ${checks} checks failed` : `\nAll ${checks} checks passed`)
  process.exit(failures ? 1 : 0)
}

/** A browser's cookies, as much as these checks need: what was set, and what to send back. */
export interface Jar {
  lines: string[]
  take(response: Response): void
  header(): string
}
export function jar(): Jar {
  const kept = new Map<string, string>()
  const lines: string[] = []
  return {
    lines,
    take(response) {
      for (const line of response.headers.getSetCookie()) {
        lines.push(line)
        const [pair] = line.split(';')
        const at = pair.indexOf('=')
        const [name, value] = [pair.slice(0, at), pair.slice(at + 1)]
        if (!value || /Max-Age=0/.test(line)) kept.delete(name)
        else kept.set(name, value)
      }
    },
    header: () => [...kept].map(([name, value]) => `${name}=${value}`).join('; '),
  }
}

export interface TestRelay {
  origin: string
  /** Run SQL against the test database and return its rows. Stops the world for a moment; fine for a test. */
  sql(query: string): unknown[]
  stop(): void
}

/**
 * Start the relay with a fresh database.
 * @param options.migrations files from cloud/migrations to apply, in order
 * @param options.vars       settings and secrets for this run (test values only)
 * @param options.port       the port to listen on; any free one if not given
 */
export async function startRelay(options: { migrations: string[]; vars: Record<string, string>; port?: number }): Promise<TestRelay> {
  const folder = mkdtempSync(path.join(tmpdir(), 'open-karaoke-relay-test-'))
  const config = path.join(folder, 'wrangler.json')
  const state = path.join(folder, 'state')
  writeFileSync(
    config,
    JSON.stringify({
      name: 'open-karaoke-relay-test',
      main: path.join(cloud, 'src/index.ts'),
      compatibility_date: '2026-06-01',
      durable_objects: { bindings: [{ name: 'PARTY', class_name: 'Party' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['Party'] }],
      rules: [{ type: 'Text', globs: ['**/*.html'], fallthrough: true }],
      d1_databases: [{ binding: 'DB', database_name: 'test', database_id: '00000000-0000-0000-0000-000000000000' }],
      vars: options.vars,
    }),
  )
  const wrangler = (args: string[]) => spawnSync('bunx', ['wrangler', ...args, '--config', config], { cwd: folder, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
  const execute = (args: string[]) => {
    const ran = wrangler(['d1', 'execute', 'test', '--local', '--persist-to', state, ...args])
    if (ran.status !== 0) throw new Error(`wrangler d1 execute failed:\n${ran.stdout}\n${ran.stderr}`)
    return ran.stdout
  }
  for (const file of options.migrations) execute(['--file', path.join(cloud, 'migrations', file)])

  const port = options.port ?? (await freePort())
  const child = spawn('bunx', ['wrangler', 'dev', '--local', '--config', config, '--persist-to', state, '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(await freePort())], {
    cwd: folder,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
    // In a process group of its own, so that stopping it stops everything it started (wrangler, workerd, esbuild).
    detached: true,
  })
  let output = ''
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
  const stop = () => {
    try {
      process.kill(-child.pid!, 'SIGTERM')
    } catch {
      // already gone
    }
    rmSync(folder, { recursive: true, force: true })
  }
  const origin = `http://127.0.0.1:${port}`
  for (let waited = 0; ; waited++) {
    if (child.exitCode != null || waited > 240) {
      stop()
      throw new Error(`The relay did not start:\n${output}`)
    }
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return {
    origin,
    sql: (query) => {
      // Through a file: a query has spaces, which do not survive being passed along as an argument.
      const file = path.join(folder, 'query.sql')
      writeFileSync(file, query)
      const out = execute(['--json', '--file', file])
      return (JSON.parse(out.slice(out.indexOf('['))) as { results: unknown[] }[])[0].results
    },
    stop,
  }
}
