/**
 * The app's line to the relay, so a phone on any network can reach the remote.
 *
 * The app keeps one WebSocket open to the relay. What arrives on it are phone
 * requests; each is put to the app's own local server exactly as a phone on
 * the home network would have put it, and the answer is sent back. So through
 * the relay a phone can do what a phone on the Wi-Fi can do, and nothing more:
 * only the remote's page, its requests and song pictures are carried.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { CODE, hostPath, MAX_RESPONSE, SECRET, type ToHost, type ToRelay } from '@shared/relayProtocol'

/** Where the relay lives. `UTABAKO_RELAY` points a test copy at one running on this machine. */
export const RELAY = process.env.UTABAKO_RELAY ?? 'https://open-karaoke-relay.bengineer.workers.dev'

export type RelayState = 'off' | 'connecting' | 'on'

interface Identity {
  code: string
  secret: string
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A new party: a code for the QR code (60 bits, unguessable) and the secret that proves this computer owns it. */
export function newIdentity(): Identity {
  const code = [...randomBytes(12)].map((byte) => BASE32[byte % 32]).join('')
  return { code, secret: randomBytes(32).toString('base64url') }
}

/** The saved party, or a new one if there is none or it is damaged. */
export function loadIdentity(file: string): Identity {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<Identity>
    if (typeof saved.code === 'string' && CODE.test(saved.code) && typeof saved.secret === 'string' && SECRET.test(saved.secret)) return { code: saved.code, secret: saved.secret }
  } catch {
    // none yet, or unreadable: make one
  }
  const made = newIdentity()
  writeFileSync(file, JSON.stringify(made), { mode: 0o600 })
  return made
}

/** Answers that are text travel as they are; anything else (pictures) as base64. */
const isText = (type: string) => /^(text\/|application\/json)/.test(type)

export class Relay {
  private socket: WebSocket | null = null
  private identity: Identity
  private wanted = false
  private retry: ReturnType<typeof setTimeout> | null = null
  private beat: ReturnType<typeof setInterval> | null = null
  private wait = 1000
  /** Phones' live connections being fed from the local server, by the relay's id for each. */
  private streams = new Map<string, AbortController>()
  state: RelayState = 'off'

  /**
   * @param file    where this computer's party code and secret are kept
   * @param local   the local server's address and the remote's token there
   * @param changed called whenever `state` changes
   */
  constructor(
    private readonly file: string,
    private readonly local: () => { origin: string; token: string },
    private readonly changed: () => void,
  ) {
    this.identity = existsSync(file) ? loadIdentity(file) : loadIdentity(file)
  }

  /** The address for the QR code. */
  get url(): string {
    return `${RELAY}/r/${this.identity.code}`
  }

  start(): void {
    this.wanted = true
    if (!this.socket) this.connect()
  }

  stop(): void {
    this.wanted = false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.socket?.close()
    this.cleanUp()
    this.set('off')
  }

  private set(state: RelayState): void {
    if (this.state === state) return
    this.state = state
    this.changed()
  }

  private cleanUp(): void {
    if (this.beat) clearInterval(this.beat)
    this.beat = null
    for (const stream of this.streams.values()) stream.abort()
    this.streams.clear()
    this.socket = null
  }

  private connect(): void {
    this.set('connecting')
    // The secret travels as the WebSocket's "protocol", which keeps it out of the address.
    const socket = new WebSocket(`${RELAY.replace(/^http/, 'ws')}/host/${this.identity.code}`, [this.identity.secret])
    this.socket = socket
    let opened = false
    socket.addEventListener('open', () => {
      opened = true
      this.wait = 1000
      this.set('on')
      this.beat = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) return
        socket.send('ping')
        // A line with nothing on it, to every phone's live connection. The relay only finds out a
        // phone has gone when it next writes to it, so this is how the app learns one left (within
        // a heartbeat or two);
        // and a connection that says something now and then is not cut for being idle.
        for (const id of this.streams.keys()) this.send({ t: 'chunk', id, data: ':\n\n' })
      }, 10_000)
    })
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return
      try {
        void this.handle(JSON.parse(event.data) as ToHost)
      } catch {
        // not something we understand: ignore it
      }
    })
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return
      this.cleanUp()
      if (!this.wanted) return this.set('off')
      // Refused before it ever opened, with no way in: most likely the code is taken. Start a new party.
      if (!opened && event.code !== 1006 && event.code !== 1001) this.renew()
      this.set('connecting')
      this.retry = setTimeout(() => this.connect(), this.wait)
      this.wait = Math.min(this.wait * 2, 30_000)
    })
    socket.addEventListener('error', () => undefined)
  }

  /** Give this computer a new code and secret (after the relay refused the old ones). */
  private renew(): void {
    this.identity = newIdentity()
    writeFileSync(this.file, JSON.stringify(this.identity), { mode: 0o600 })
  }

  private send(message: ToRelay): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  private async handle(message: ToHost): Promise<void> {
    if (message.t === 'close') {
      this.streams.get(message.id)?.abort()
      this.streams.delete(message.id)
      return
    }
    const { origin, token } = this.local()
    const url = new URL(message.path, 'http://relay.invalid')
    const path = hostPath(url.pathname, url.search, this.identity.code, token)

    if (message.t === 'req') {
      if (!path) return this.send({ t: 'res', id: message.id, status: 404, type: 'text/plain', cache: null, body: 'Not found', base64: false })
      try {
        const response = await fetch(origin + path, {
          method: message.method,
          headers: { 'X-Client': message.client, 'Accept-Language': message.language, ...(message.body == null ? {} : { 'Content-Type': 'application/json' }) },
          body: message.body ?? undefined,
        })
        const type = response.headers.get('content-type') ?? 'application/octet-stream'
        const data = Buffer.from(await response.arrayBuffer())
        if (data.length > MAX_RESPONSE) return this.send({ t: 'res', id: message.id, status: 502, type: 'text/plain', cache: null, body: 'Too large', base64: false })
        const text = isText(type)
        this.send({ t: 'res', id: message.id, status: response.status, type, cache: response.headers.get('cache-control'), body: text ? data.toString('utf8') : data.toString('base64'), base64: !text })
      } catch {
        this.send({ t: 'res', id: message.id, status: 502, type: 'text/plain', cache: null, body: 'The app could not answer', base64: false })
      }
      return
    }

    // A phone's live connection: open the same one locally and pass along whatever it says.
    if (!path) return this.send({ t: 'end', id: message.id })
    const stop = new AbortController()
    this.streams.set(message.id, stop)
    try {
      const response = await fetch(origin + path, { headers: { 'Accept-Language': message.language }, signal: stop.signal })
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        this.send({ t: 'chunk', id: message.id, data: decoder.decode(value, { stream: true }) })
      }
    } catch {
      // the phone left, or the app is closing
    }
    if (this.streams.delete(message.id)) this.send({ t: 'end', id: message.id })
  }
}
