/**
 * The Open Karaoke relay.
 *
 * A phone on any network opens https://<this>/r/<code>. The computer running
 * the app holds one WebSocket open to the same party. Every request from a
 * phone is handed to the computer and its answer handed back; nothing about a
 * party is kept here, and nothing is read on the way through.
 *
 * Every party shares this one address, so nothing a party's computer sends is
 * ever served as a page or a script: the remote's page is the relay's own
 * copy, a computer's answers go out only as data (JSON) or as a picture, and
 * the page may not register a service worker. Otherwise one party's computer
 * could run code in another party's phones.
 */
import { DurableObject } from 'cloudflare:workers'
import { ANSWER_WITHIN, CODE, codeFromDigest, MAX_PHONES, MAX_REQUEST, MAX_RESPONSE, METHODS, SECRET, type Method, type ToHost, type ToRelay } from '../../src/shared/relayProtocol'
import { assembleRemote } from '../../src/shared/remotePage'
import { chartQuery } from '../../src/shared/chartQuery'
import { SAME_LENGTH } from '../../src/shared/chart'
// The remote's page, as this version of the relay was deployed with it.
import remoteHtml from '../../resources/remote/index.html'

interface Env {
  PARTY: DurableObjectNamespace<Party>
  /** Shared charts. Absent until the database has been made (see cloud/README.md): lookups then find nothing. */
  CHARTS?: D1Database
}

/** On anything that is not the page: nothing in it may run, load or be framed. */
const INERT = "default-src 'none'; sandbox; frame-ancestors 'none'"
/** On the page: its own inline script and style, pictures from here and from YouTube's thumbnails, and nothing else. */
const PAGE = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com; connect-src 'self'; media-src 'self' blob:; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const text = (status: number, message: string) =>
  new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': INERT } })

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
    // No page here has a service worker, and none may be given one.
    if (request.headers.has('Service-Worker')) return text(403, 'Not allowed')
    if (url.pathname === '/') return text(200, 'Open Karaoke relay. Scan the code in the app to join a party.')
    if (url.pathname.startsWith('/charts/')) return chart(request, url, env)
    const code = partyOf(request, url)
    if (!code) return text(404, 'Not found')
    return env.PARTY.get(env.PARTY.idFromName(code)).fetch(request)
  },
}

/**
 * The best shared chart for a video, for a recording of the given length.
 * Anyone may ask; nothing about who asked is kept.
 */
async function chart(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method !== 'GET') return text(405, 'Method not allowed')
  const asked = chartQuery(url.pathname, url.search)
  if (!asked) return text(400, 'Bad request')
  const found = await env.CHARTS?.prepare(
    'select body from chart where video_id = ?1 and removed_at is null and abs(audio_seconds - ?2) <= ?3 order by (good - bad) desc, version desc, created_at desc limit 1',
  )
    .bind(asked.videoId, asked.seconds, SAME_LENGTH)
    .first<{ body: string }>()
  if (!found) return new Response('{"error":"No chart"}', { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': INERT } })
  return new Response(found.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': INERT } })
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

/** A request's body as text, or false if it is bigger than a phone has any reason to send. Stops reading at the limit. */
async function limited(request: Request): Promise<string | false> {
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_REQUEST) return false
  if (!request.body) return ''
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_REQUEST) {
      await reader.cancel()
      return false
    }
    parts.push(value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return new TextDecoder().decode(whole)
}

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
      // A code is made from its secret, so only the holder of the secret can answer for it,
      // with nothing kept here to say so and no way for a code to pass to anyone else later.
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))
      if (codeFromDigest(digest) !== code) return text(403, 'This party belongs to another computer')
      for (const old of this.ctx.getWebSockets('host')) old.close(1012, 'Replaced by a newer connection')
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1], ['host'])
      return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': secret } })
    }

    // ---- a phone
    if (!METHODS.includes(request.method as Method)) return text(405, 'Method not allowed')
    if (!this.host) return first === 'r' ? offline() : text(503, 'The computer is not connected')
    const language = (request.headers.get('Accept-Language') ?? '').slice(0, 200)

    // The remote's page: the relay's own copy, never anything the computer sent.
    if (first === 'r') {
      if (request.method !== 'GET') return text(405, 'Method not allowed')
      return new Response(assembleRemote(remoteHtml, language), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': PAGE,
          // Pictures are asked for without the party's code, so the page leaves it in a cookie.
          'Set-Cookie': `party=${code}; Path=/cover; Max-Age=86400; Secure; HttpOnly; SameSite=Lax`,
        },
      })
    }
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
    const body = request.method === 'POST' ? await limited(request) : null
    if (body === false) return text(413, 'Request too large')
    const answer = await new Promise<Extract<ToRelay, { t: 'res' }> | null>((resolve) => {
      this.waiting.set(id, resolve)
      setTimeout(() => resolve(null), ANSWER_WITHIN)
      this.tell({ t: 'req', id, method: request.method as Method, path: url.pathname + url.search, client: (request.headers.get('X-Client') ?? '').slice(0, 64), language, body })
    })
    this.waiting.delete(id)
    if (!answer) return text(504, 'The computer did not answer')
    // Whatever the computer says it is sending, it goes out as data or as a picture, and nothing else.
    const type = first === 'api' ? 'application/json; charset=utf-8' : /^image\/(jpeg|png|webp)$/.test(answer.type) ? answer.type : null
    if (!type || (first === 'api') === answer.base64) return text(502, 'The computer sent something unexpected')
    const status = Number.isInteger(answer.status) && answer.status >= 200 && answer.status <= 599 ? answer.status : 502
    const cache = first === 'cover' && status === 200 ? 'private, max-age=3600' : 'no-store'
    const headers = { 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': INERT }
    return new Response(answer.base64 ? bytes(answer.body) : answer.body, { status, headers })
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
}

/** What a phone sees when the computer is not there. */
function offline(): Response {
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Karaoke</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#061422;color:#eaf6ff;font:600 1.1rem/1.5 system-ui;text-align:center;padding:32px">
<p>The computer running Open Karaoke is not connected right now.<br>Open the app there, then reload this page.</p>`
  return new Response(page, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '5' } })
}
