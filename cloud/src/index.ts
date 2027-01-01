/**
 * The Open Karaoke relay.
 *
 * A phone on any network opens https://<this>/r/<code>. The computer running
 * the app holds one WebSocket open to the same party. Every request from a
 * phone is handed to the computer and its answer handed back; nothing about a
 * party is kept here once it is over, and nothing is read on the way through.
 */
import { DurableObject } from 'cloudflare:workers'
import { ANSWER_WITHIN, CODE, MAX_PHONES, MAX_REQUEST, MAX_RESPONSE, METHODS, SECRET, type Method, type ToHost, type ToRelay } from '../../src/shared/relayProtocol'

interface Env {
  PARTY: DurableObjectNamespace<Party>
}

const text = (status: number, message: string) => new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

/** The party a request belongs to: named in the address, or for pictures remembered in a cookie. */
function partyOf(request: Request, url: URL): string | null {
  const [, first, second] = url.pathname.split('/')
  if ((first === 'r' || first === 'api' || first === 'host') && CODE.test(second ?? '')) return second
  if (first === 'cover') {
    const cookie = /(?:^|;\s*)party=([a-z2-7]{12})(?:;|$)/.exec(request.headers.get('Cookie') ?? '')
    return cookie ? cookie[1] : null
  }
  return null
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/') return text(200, 'Open Karaoke relay. Scan the code in the app to join a party.')
    const code = partyOf(request, url)
    if (!code) return text(404, 'Not found')
    return env.PARTY.get(env.PARTY.idFromName(code)).fetch(request)
  },
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

export class Party extends DurableObject<Env> {
  /** Phone requests waiting for the host's answer. */
  private waiting = new Map<string, (answer: Extract<ToRelay, { t: 'res' }> | null) => void>()
  /** Phones' live connections, by id. */
  private streams = new Map<string, ReadableStreamDefaultController<Uint8Array>>()
  private next = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // The computer says "ping" now and then to keep its line open; answering costs nothing and wakes nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private get host(): WebSocket | null {
    return this.ctx.getWebSockets('host')[0] ?? null
  }

  private tell(message: ToHost): boolean {
    const host = this.host
    if (!host) return false
    host.send(JSON.stringify(message))
    return true
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const [, first, code] = url.pathname.split('/')

    // ---- the computer connecting
    if (first === 'host') {
      if (request.headers.get('Upgrade') !== 'websocket') return text(426, 'Expected a WebSocket')
      const secret = request.headers.get('Sec-WebSocket-Protocol') ?? ''
      if (!SECRET.test(secret)) return text(400, 'Bad secret')
      // The first computer to claim a code owns it; only the same secret may claim it again.
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      const owner = await this.ctx.storage.get<string>('owner')
      if (owner && owner !== digest) return text(403, 'This party belongs to another computer')
      if (!owner) await this.ctx.storage.put('owner', digest)
      // A party unused for a month is forgotten, so its code can be claimed afresh.
      await this.ctx.storage.setAlarm(Date.now() + 30 * 24 * 3600 * 1000)
      for (const old of this.ctx.getWebSockets('host')) old.close(1012, 'Replaced by a newer connection')
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1], ['host'])
      return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': secret } })
    }

    // ---- a phone
    if (!METHODS.includes(request.method as Method)) return text(405, 'Method not allowed')
    if (!this.host) return first === 'r' ? offline() : text(503, 'The computer is not connected')
    const language = (request.headers.get('Accept-Language') ?? '').slice(0, 200)
    const id = `${++this.next}`

    // Its live connection: held open, fed by the host.
    if (first === 'api' && url.pathname === `/api/${code}/events`) {
      if (this.streams.size >= MAX_PHONES) return text(503, 'This party is full')
      // When the phone goes away its stream is cancelled, which is how the host comes to hear of it.
      const readable = new ReadableStream<Uint8Array>({
        start: (controller) => void this.streams.set(id, controller),
        cancel: () => this.drop(id, true),
      })
      this.tell({ t: 'open', id, path: url.pathname + url.search, language })
      return new Response(readable, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } })
    }

    // Anything else: one question, one answer.
    const body = request.method === 'POST' ? await request.text() : null
    if (body && body.length > MAX_REQUEST) return text(413, 'Request too large')
    const answer = await new Promise<Extract<ToRelay, { t: 'res' }> | null>((resolve) => {
      this.waiting.set(id, resolve)
      setTimeout(() => resolve(null), ANSWER_WITHIN)
      this.tell({ t: 'req', id, method: request.method as Method, path: url.pathname + url.search, client: (request.headers.get('X-Client') ?? '').slice(0, 64), language, body })
    })
    this.waiting.delete(id)
    if (!answer) return text(504, 'The computer did not answer')
    const headers = new Headers({ 'Content-Type': answer.type, 'Cache-Control': answer.cache ?? 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    // Pictures are asked for without the party's code, so the page leaves it in a cookie.
    if (first === 'r') headers.append('Set-Cookie', `party=${code}; Path=/cover; Max-Age=86400; Secure; HttpOnly; SameSite=Lax`)
    return new Response(answer.base64 ? bytes(answer.body) : answer.body, { status: answer.status, headers })
  }

  /** Forget a phone's live connection, and tell the host if it was the phone that left. */
  private drop(id: string, tellHost: boolean): void {
    const stream = this.streams.get(id)
    if (!stream) return
    this.streams.delete(id)
    try {
      stream.close()
    } catch {
      // already closed from the other end
    }
    if (tellHost) this.tell({ t: 'close', id })
  }

  webSocketMessage(_socket: WebSocket, raw: string | ArrayBuffer): void {
    if (typeof raw !== 'string' || raw.length > MAX_RESPONSE * 1.4) return
    let message: ToRelay
    try {
      message = JSON.parse(raw) as ToRelay
    } catch {
      return
    }
    if (message.t === 'res') this.waiting.get(message.id)?.(message)
    else if (message.t === 'chunk') {
      try {
        this.streams.get(message.id)?.enqueue(new TextEncoder().encode(message.data))
      } catch {
        this.drop(message.id, true)
      }
    }
    else if (message.t === 'end') this.drop(message.id, false)
  }

  /** The computer went away: every phone is let go, and reconnects by itself when it is back. */
  webSocketClose(): void {
    for (const id of [...this.streams.keys()]) this.drop(id, false)
    for (const answer of this.waiting.values()) answer(null)
  }

  webSocketError(): void {
    this.webSocketClose()
  }

  async alarm(): Promise<void> {
    if (!this.host) await this.ctx.storage.deleteAll()
    else await this.ctx.storage.setAlarm(Date.now() + 30 * 24 * 3600 * 1000)
  }
}

/** What a phone sees when the computer is not there. */
function offline(): Response {
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Karaoke</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#061422;color:#eaf6ff;font:600 1.1rem/1.5 system-ui;text-align:center;padding:32px">
<p>The computer running Open Karaoke is not connected right now.<br>Open the app there, then reload this page.</p>`
  return new Response(page, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '5' } })
}
