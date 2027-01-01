import { randomBytes } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import https from 'node:https'
import path from 'node:path'
import type { Recommendation } from '@shared/recommend'
import { REMOTE_COMMANDS, type AppState, type ConnectedPhone, type LibrarySong, type PhoneMicReading, type RemoteCommand, type SearchResult } from '@shared/types'
import { LOCALES, matchLocale } from '@shared/locales'
import { parseYouTubeUrl, watchUrl } from '@shared/youtube'
import { assembleRemote } from '@shared/remotePage'
import { cleanReadings, isDataOffer } from '@shared/directLink'
import { WaitingRoom, type Knock, type Standing } from '@shared/waitingRoom'
import { MAX_REQUEST } from '@shared/relayProtocol'
import { watchRequest, type WatchRequest } from '@shared/watchParty'
import { lanAddress } from './network'

const PREFERRED_PORT = 4747
/** How long a waiting phone may be gone (a reload, a dropped connection) before its request leaves the door. */
export const GONE_AFTER_MS = 15_000
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
}

export interface ServerHooks {
  remotePage: string
  state(): AppState
  search(query: string): Promise<SearchResult[]>
  /** New songs by artists sung lately or already in the library. */
  recommendations(): Promise<Recommendation[]>
  /** Change how strictly pitch is judged. Returns false for an unknown mode. */
  setScoring(mode: unknown): boolean
  queueSong(songId: string, singer: string, owner: string, key?: number): string
  queueVideo(request: { videoId: string; url: string; title: string; thumbnail: string | null; singer: string; owner: string; key?: number }): string
  /** The key this singer used for this song last time (0 if never). */
  rememberedKey(singer: string, songId: string): number
  /** Changes the key of an entry `owner` added. Returns false otherwise. */
  setOwnKey(id: string, key: number, owner: string): boolean
  /** Moves an entry to a place in the line. Any remote may reorder, as any may skip a song. */
  moveInQueue(id: string, index: number): void
  /** Removes the entry if `owner` added it. Returns false otherwise. */
  removeOwn(id: string, owner: string): boolean
  /** Pitch readings from a phone being used as the microphone. */
  phoneMic(client: string, readings: PhoneMicReading[]): void
  /**
   * A phone offers a direct link for its microphone readings (experimental;
   * see src/shared/directLink.ts). Resolves to the answer, or null if no link can be made.
   */
  directOffer(client: string, sdp: string): Promise<string | null>
  /**
   * A browser asks to watch the party (see src/shared/watchParty.ts). Resolves
   * to the status and the answer to give it, which is always data.
   */
  watch(client: string, request: WatchRequest): Promise<{ status: number; body: Record<string, unknown> }>
  /** Choose which of the Mac's microphones are in use (none = the system's default). */
  selectMics(deviceIds: string[]): void
  /** Pass a remote-control button press on to the singing screen. */
  control(command: RemoteCommand): void
  /** A phone connected, left, or gave a new name. */
  phonesChanged(): void
  mediaFile(songId: string, name: string): string | null
  coverFile(songId: string): string | null
}


/** A name a phone gave, cut to a sensible length; empty when it gave none. */
const phoneName = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, 40) : '')

function isLoopback(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}


/**
 * The phone page, with every language's words written into it.
 *
 * The page keeps no words of its own: they come from the same files as the
 * desktop app's (src/shared/locales/). The language it opens in is the first
 * of the phone's own languages (`accept`, the Accept-Language header) that is
 * spoken here; the phone can change it and remembers its choice.
 */
const remotePage = async (file: string, accept: string): Promise<string> => assembleRemote(await fs.readFile(file, 'utf8'), accept)

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

async function readJson(request: IncomingMessage, limit = 16_384): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > limit) throw new Error('Request too large')
    chunks.push(chunk as Buffer)
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!parsed || typeof parsed !== 'object') throw new Error('Expected an object')
  return parsed as Record<string, unknown>
}

/**
 * Send a file, honouring Range requests.
 * Video players ask for byte ranges to seek; without this, seeking fails.
 */
async function sendFile(request: IncomingMessage, response: ServerResponse, file: string, headers: Record<string, string> = {}): Promise<void> {
  const { size } = await fs.stat(file)
  const base = {
    'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    ...headers,
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '')
  if (!range || (!range[1] && !range[2])) {
    response.writeHead(200, { ...base, 'Content-Length': size })
    createReadStream(file).pipe(response)
    return
  }
  const start = range[1] ? Number(range[1]) : Math.max(size - Number(range[2]), 0)
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start > end || start >= size) {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` })
    response.end()
    return
  }
  response.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
  createReadStream(file, { start, end }).pipe(response)
}

/**
 * One small HTTP server with two jobs:
 *
 *  - the phone page guests reach by scanning the QR code, and its API
 *  - song media for the app's own window (this Mac only)
 *
 * Both are guarded by random tokens made fresh each time the app starts:
 * the phone token travels in the QR code, the media token never leaves the app.
 */
export class LocalServer {
  readonly remoteToken = randomBytes(6).toString('base64url')
  private readonly mediaToken = randomBytes(16).toString('base64url')
  private readonly listeners = new Set<ServerResponse>()
  /** Which phone each open connection belongs to, and the name it gave. */
  private readonly phones = new Map<ServerResponse, ConnectedPhone>()
  /** Phones the host has blocked. They stay out until the app is restarted. */
  private readonly removed = new Set<string>()
  /**
   * The waiting room ("Ask before letting phones join"): who has been let in, who is at the door.
   * It covers phones on the home network and phones coming through the internet link alike,
   * because both kinds of request arrive here.
   */
  private readonly room = new WaitingRoom(() => randomBytes(6).toString('base64url'))
  /** Whether someone already in may answer the door from their phone. */
  private guestsAnswer = false
  /** Phones waiting at the door: their open connections, which are told the answer and nothing else. */
  private readonly outside = new Map<ServerResponse, { id: string; name: string; relayed: boolean }>()
  private lapsing: ReturnType<typeof setInterval> | null = null
  /**
   * Requests that came through the internet relay carry this, which only the app knows.
   * A phone that is not on this network is not told this computer's local address.
   */
  readonly relayKey = randomBytes(24).toString('base64url')
  private readonly relayed = new Set<ServerResponse>()
  private server = http.createServer((request, response) => {
    this.handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) sendJson(response, 400, { error: error instanceof Error ? error.message : 'Bad request' })
      else response.end()
    })
  })
  port = 0
  /** Port of the https copy of this server, or 0 if there is none. Phones need https to use their microphone. */
  securePort = 0
  private secure: https.Server | null = null

  constructor(private readonly hooks: ServerHooks) {}

  async start(): Promise<void> {
    const listen = (port: number) =>
      new Promise<void>((resolve, reject) => {
        this.server.once('error', reject)
        this.server.listen(port, '0.0.0.0', () => {
          this.server.off('error', reject)
          resolve()
        })
      })
    await listen(PREFERRED_PORT).catch(() => listen(0))
    this.port = (this.server.address() as { port: number }).port
  }

  /** Serve the same pages over https as well, using the given certificate. */
  async startSecure(tls: { key: Buffer; cert: Buffer }): Promise<void> {
    const secure = https.createServer(tls, (request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        if (!response.headersSent) sendJson(response, 400, { error: error instanceof Error ? error.message : 'Bad request' })
        else response.end()
      })
    })
    const listen = (port: number) =>
      new Promise<void>((resolve, reject) => {
        secure.once('error', reject)
        secure.listen(port, '0.0.0.0', () => {
          secure.off('error', reject)
          resolve()
        })
      })
    await listen(PREFERRED_PORT + 1).catch(() => listen(0))
    this.secure = secure
    this.securePort = (secure.address() as { port: number }).port
  }

  stop(): void {
    if (this.lapsing) clearInterval(this.lapsing)
    for (const waiting of this.outside.keys()) waiting.end()
    for (const listener of this.listeners) listener.end()
    this.server.close()
    this.secure?.close()
  }

  /** The phones with the remote open now, in the order they joined. A phone with two tabs open counts once. */
  get connected(): ConnectedPhone[] {
    const seen = new Map<string, ConnectedPhone>()
    for (const phone of this.phones.values()) seen.set(phone.id, { ...phone })
    return [...seen.values()]
  }

  /**
   * Remove a phone: it is told, and its connections are closed. Songs it already queued stay in the line.
   *
   * Blocked, it is kept out until the app is restarted. Not blocked, it is put back outside the
   * waiting room, where it may ask again; with the waiting room off that would mean nothing
   * (it would simply come back in), so then a removal is always a block.
   * (A phone is known by an id it keeps itself, so clearing its browser's data
   * would let it back in; this is for a guest fooling around, not a lock.)
   */
  boot(id: string, block = true): boolean {
    const blocked = block || !this.room.ask
    if (blocked) {
      this.removed.add(id)
      this.room.block(id)
    } else {
      this.room.remove(id)
    }
    for (const [connection, phone] of this.phones) {
      if (phone.id !== id) continue
      connection.end(blocked ? 'event: removed\ndata: {}\n\n' : `event: door\ndata: ${JSON.stringify({ standing: 'away' satisfies Standing })}\n\n`)
      this.listeners.delete(connection)
      this.relayed.delete(connection)
      this.phones.delete(connection)
    }
    this.tellOutside(id, blocked ? 'blocked' : 'away')
    this.doorChanged()
    return blocked
  }

  // ---- the waiting room

  /** The waiting room's settings, and who is at the door now. */
  get door(): { ask: boolean; guests: boolean; waiting: Knock[] } {
    return { ask: this.room.ask, guests: this.guestsAnswer, waiting: this.room.door(Date.now()) }
  }

  /**
   * Switch "Ask before letting phones join" and "Guests can let others in".
   * Switching asking on leaves every phone already connected in.
   */
  setDoor(ask: boolean, guests: boolean): void {
    this.room.setAsk(ask, this.connected.map((phone) => phone.id))
    this.guestsAnswer = ask && guests
    if (!ask) {
      // Nobody has to wait any more: those at the door come straight in.
      for (const [connection, phone] of [...this.outside]) this.admit(connection, phone)
    }
    if (ask && !this.lapsing) {
      // A request nobody answers lapses: the phone is told, and may ask again.
      this.lapsing = setInterval(() => {
        const gone = this.room.lapse(Date.now())
        for (const id of gone) this.tellOutside(id, 'away')
        if (gone.length) this.doorChanged()
      }, 15_000)
      this.lapsing.unref?.()
    }
    this.doorChanged()
  }

  /** Answer someone at the door. Returns false if that request is no longer there. */
  answerDoor(key: string, letIn: boolean): boolean {
    const id = this.room.answer(key, letIn, Date.now())
    if (!id) return false
    if (letIn) this.letIn(id)
    else this.tellOutside(id, 'away')
    this.doorChanged()
    return true
  }

  /** Let in everyone at the door: for the start of a party. */
  letEveryoneIn(): void {
    for (const id of this.room.letEveryoneIn(Date.now())) this.letIn(id)
    this.doorChanged()
  }

  /** A phone at the door was let in: each of its waiting connections becomes an ordinary one. */
  private letIn(id: string): void {
    for (const [connection, phone] of [...this.outside]) if (phone.id === id) this.admit(connection, phone)
  }

  private admit(connection: ServerResponse, phone: { id: string; name: string; relayed: boolean }): void {
    this.outside.delete(connection)
    connection.write(`event: door\ndata: ${JSON.stringify({ standing: 'in' satisfies Standing })}\n\n`)
    connection.write(`event: state\ndata: ${JSON.stringify(this.phoneState(phone.relayed))}\n\n`)
    if (phone.relayed) this.relayed.add(connection)
    this.listeners.add(connection)
    this.phones.set(connection, { id: phone.id, name: phone.name })
  }

  /** Tell a phone at the door that it will not be let in (for now, or at all), and close its connections. */
  private tellOutside(id: string, standing: Standing): void {
    for (const [connection, phone] of [...this.outside]) {
      if (phone.id !== id) continue
      this.outside.delete(connection)
      connection.end(`event: door\ndata: ${JSON.stringify({ standing })}\n\n`)
    }
  }

  /**
   * A waiting phone's connection closed. If it has not come back in a moment (a reload does),
   * its request leaves the door, so that requests from phones that are gone do not pile up there.
   */
  private leftTheDoor(id: string): void {
    const timer = setTimeout(() => {
      for (const phone of this.outside.values()) if (phone.id === id) return
      if (this.room.leave(id)) this.doorChanged()
    }, GONE_AFTER_MS)
    timer.unref?.()
  }

  /** The door or the list of phones changed: the window is told, and so are phones that may answer the door. */
  private doorChanged(): void {
    this.hooks.phonesChanged()
    if (this.guestsAnswer) this.broadcast()
  }

  /**
   * Readings that reached the computer over a phone's direct link instead of
   * as a request. They are treated the same: made safe, and dropped if the
   * host has removed that phone.
   */
  directMic(client: string, readings: unknown): void {
    // A phone that is not in (blocked, put back outside, or never let in) is not heard, by whichever road its readings come.
    if (!client || this.removed.has(client) || this.room.standing(client, Date.now()) !== 'in' || !Array.isArray(readings)) return
    this.hooks.phoneMic(client, cleanReadings(readings))
  }

  /** The ports phones connect to: the plain one, and the secure one if it is running. */
  get ports(): number[] {
    return this.securePort ? [this.port, this.securePort] : [this.port]
  }

  get remoteUrl(): string {
    return `http://${lanAddress()}:${this.port}/r/${this.remoteToken}`
  }

  mediaUrl(songId: string, name: string): string {
    return `http://127.0.0.1:${this.port}/media/${this.mediaToken}/${songId}/${encodeURIComponent(name)}`
  }

  coverUrl(songId: string): string {
    return `http://127.0.0.1:${this.port}/cover/${songId}`
  }

  /** What phones are allowed to see: the line-up, not the whole library. */
  private phoneState(relayed = false) {
    const { queue, nowPlaying, jobs, library, stage, mics, micIds, scoring } = this.hooks.state()
    const secureUrl = this.securePort && !relayed ? `https://${lanAddress()}:${this.securePort}/r/${this.remoteToken}` : null
    const scoreCount = library.reduce((sum, song) => sum + song.plays, 0)
    // Who is at the door, for phones allowed to answer it. (Only phones already let in are ever sent this.)
    const door = this.guestsAnswer ? this.room.door(Date.now()) : undefined
    return { queue, nowPlaying, jobs, stage, mics, micIds, scoring, secureUrl, songCount: library.length, scoreCount, ...(door ? { door } : {}) }
  }

  /** Push the latest state to every connected phone. */
  broadcast(): void {
    const local = `event: state\ndata: ${JSON.stringify(this.phoneState())}\n\n`
    const far = `event: state\ndata: ${JSON.stringify(this.phoneState(true))}\n\n`
    for (const listener of this.listeners) listener.write(this.relayed.has(listener) ? far : local)
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const method = request.method ?? 'GET'

    // ---- media for the app window: this Mac only
    if (parts[0] === 'media' && parts.length === 4 && method === 'GET') {
      if (!isLoopback(request) || parts[1] !== this.mediaToken) return sendJson(response, 403, { error: 'Forbidden' })
      const file = this.hooks.mediaFile(parts[2], parts[3])
      if (!file) return sendJson(response, 404, { error: 'Not found' })
      return sendFile(request, response, file, { 'Access-Control-Allow-Origin': '*' })
    }

    if (parts[0] === 'cover' && parts.length === 2 && method === 'GET') {
      const file = this.hooks.coverFile(parts[1])
      if (!file) return sendJson(response, 404, { error: 'Not found' })
      return sendFile(request, response, file, { 'Cache-Control': 'max-age=3600' })
    }

    // ---- the phone page
    if (parts[0] === 'r' && parts[1] === this.remoteToken && parts.length === 2 && method === 'GET') {
      const page = await remotePage(this.hooks.remotePage, String(request.headers['accept-language'] ?? ''))
      response.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' })
      response.end(page)
      return
    }

    // ---- the phone API: /api/<token>/...
    if (parts[0] !== 'api' || parts[1] !== this.remoteToken) return sendJson(response, 404, { error: 'Not found' })
    const route = parts.slice(2).join('/')
    const owner = String(request.headers['x-client'] ?? '').slice(0, 64)

    // Every request says which phone it is from: the live connection in its address
    // (a browser cannot put headers on one), everything else in a header. A request
    // that names no phone is refused, so none can be open without the host seeing
    // it on the list, and none can slip past a removal by leaving its name off.
    const named = (url.searchParams.get('client') ?? '').slice(0, 64)
    const asking = route === 'events' ? named : owner
    if (!asking) return sendJson(response, 400, { error: 'Missing client id' })
    // One request, one phone: naming two different ones is refused.
    if (named && owner && named !== owner) return sendJson(response, 400, { error: 'Mismatched client id' })
    // A phone the host removed is told so, and gets nothing else.
    if (this.removed.has(asking) || (named && this.removed.has(named)) || (owner && this.removed.has(owner))) {
      if (route === 'events' && method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
        response.end('event: removed\ndata: {}\n\n')
        return
      }
      return sendJson(response, 403, { error: 'This phone was removed' })
    }

    // ---- the waiting room: a phone that has not been let in is told where it stands, and nothing about the party
    if (this.room.ask) {
      const now = Date.now()
      if (route === 'events' && method === 'GET') {
        const name = phoneName(url.searchParams.get('name'))
        const viaRelay = request.headers['x-relay'] === this.relayKey
        // On the home network a phone's address tells one device from another; through the internet
        // link every phone arrives from the app's own line to the relay, so there is nothing to tell apart.
        const { standing, added } = this.room.knock(asking, name, now, viaRelay ? null : (request.socket.remoteAddress ?? null))
        if (standing !== 'in') {
          response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
          response.write(`event: door\ndata: ${JSON.stringify({ standing })}\n\n`)
          // Waiting: the connection stays open until the door is answered. Anything else: that is all there is to say.
          if (standing !== 'waiting') return void response.end()
          this.outside.set(response, { id: asking, name, relayed: viaRelay })
          // However this connection ends, and whether or not it was let in first, nothing is left behind.
          request.on('close', () => {
            const wasWaiting = this.outside.delete(response)
            this.listeners.delete(response)
            this.relayed.delete(response)
            if (this.phones.delete(response)) this.hooks.phonesChanged()
            if (wasWaiting) this.leftTheDoor(asking)
          })
          if (added) this.doorChanged()
          return
        }
      } else {
        const standing = this.room.standing(asking, now)
        if (standing !== 'in') {
          // The one thing a waiting phone may say: the name to show at the door.
          if (route === 'hello' && method === 'POST' && standing === 'waiting') {
            const name = phoneName((await readJson(request)).name)
            this.room.rename(asking, name)
            // Its waiting connections carry the name in with them when the door is opened.
            for (const phone of this.outside.values()) if (phone.id === asking) phone.name = name
            this.doorChanged()
            return sendJson(response, 200, { ok: true })
          }
          return sendJson(response, 403, { error: 'Waiting to be let in', door: standing })
        }
      }
    }

    if (route === 'events' && method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
      const viaRelay = request.headers['x-relay'] === this.relayKey
      if (viaRelay) this.relayed.add(response)
      response.write(`event: state\ndata: ${JSON.stringify(this.phoneState(viaRelay))}\n\n`)
      this.listeners.add(response)
      this.phones.set(response, { id: asking, name: phoneName(url.searchParams.get('name')) })
      this.hooks.phonesChanged()
      request.on('close', () => {
        this.listeners.delete(response)
        this.relayed.delete(response)
        if (this.phones.delete(response)) this.hooks.phonesChanged()
      })
      return
    }

    // A phone's singer changed their name.
    if (route === 'hello' && method === 'POST') {
      if (!owner) return sendJson(response, 400, { error: 'Missing client id' })
      const name = phoneName((await readJson(request)).name)
      for (const phone of this.phones.values()) if (phone.id === owner) phone.name = name
      this.hooks.phonesChanged()
      return sendJson(response, 200, { ok: true })
    }

    if (route === 'library' && method === 'GET') {
      const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const songs: LibrarySong[] = this.hooks.state().library
      const matches = query ? songs.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(query)) : songs
      return sendJson(response, 200, { songs: matches.slice(0, 200) })
    }

    if (route === 'search' && method === 'GET') {
      const query = (url.searchParams.get('q') ?? '').trim().slice(0, 120)
      if (query.length < 2) return sendJson(response, 200, { results: [] })
      return sendJson(response, 200, { results: await this.hooks.search(query) })
    }

    if (route === 'queue' && method === 'POST') {
      if (!owner) return sendJson(response, 400, { error: 'Missing client id' })
      const body = await readJson(request)
      const singer = String(body.singer ?? '')
      const key = typeof body.key === 'number' && Number.isInteger(body.key) && Math.abs(body.key) <= 6 ? body.key : undefined
      if (typeof body.songId === 'string') {
        return sendJson(response, 200, { id: this.hooks.queueSong(body.songId, singer, owner, key) })
      }
      // Phones may only ask for YouTube videos, never arbitrary links.
      const videoId = typeof body.videoId === 'string' ? parseYouTubeUrl(watchUrl(body.videoId)) : null
      if (!videoId) return sendJson(response, 400, { error: 'Pick a song first' })
      const id = this.hooks.queueVideo({
        videoId,
        url: watchUrl(videoId),
        title: String(body.title ?? 'Untitled').slice(0, 200),
        thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        singer,
        owner,
        key,
      })
      return sendJson(response, 200, { id })
    }

    if (route === 'mic' && method === 'POST') {
      const body = await readJson(request)
      if (!owner) return sendJson(response, 400, { error: 'Missing client id' })
      this.hooks.phoneMic(owner, cleanReadings(Array.isArray(body.readings) ? body.readings : []))
      return sendJson(response, 200, { ok: true })
    }

    // Experimental: a phone asks to send its microphone readings straight to this computer.
    if (route === 'direct' && method === 'POST') {
      const { sdp } = await readJson(request)
      if (!isDataOffer(sdp)) return sendJson(response, 400, { error: 'Not an offer of a direct link' })
      const answer = await this.hooks.directOffer(owner, sdp)
      return answer ? sendJson(response, 200, { sdp: answer }) : sendJson(response, 503, { error: 'No direct link' })
    }

    // A browser asks to watch the party: is one on, and then how the two ends reach each other.
    if (route === 'watch' && method === 'POST') {
      // An offer of sound and picture is longer than anything else a page sends: as much as the relay carries.
      const asked = watchRequest(await readJson(request, MAX_REQUEST))
      if (!asked) return sendJson(response, 400, { error: 'Not a watch request' })
      const { status, body } = await this.hooks.watch(owner, asked)
      // Removed while the answer was being made: it is not handed over.
      if (this.removed.has(owner) || this.room.standing(owner, Date.now()) !== 'in') return sendJson(response, 403, { refused: 'removed' })
      return sendJson(response, status, body)
    }

    if (route === 'microphone' && method === 'POST') {
      const { deviceIds } = await readJson(request)
      const known = this.hooks.state().mics.map((mic) => mic.id)
      if (!Array.isArray(deviceIds) || deviceIds.length > 4 || !deviceIds.every((id) => typeof id === 'string' && known.includes(id))) {
        return sendJson(response, 400, { error: 'Unknown microphone' })
      }
      this.hooks.selectMics(deviceIds as string[])
      return sendJson(response, 200, { ok: true })
    }

    if (route === 'scoring' && method === 'POST') {
      const { mode } = await readJson(request)
      if (!this.hooks.setScoring(mode)) return sendJson(response, 400, { error: 'Unknown scoring mode' })
      return sendJson(response, 200, { ok: true })
    }

    // Someone already in answers the door, if the host allows guests to.
    if (parts[2] === 'door' && parts.length === 5 && (parts[4] === 'in' || parts[4] === 'away') && method === 'POST') {
      if (!this.guestsAnswer) return sendJson(response, 403, { error: 'Only the host can let phones in' })
      return this.answerDoor(parts[3].slice(0, 64), parts[4] === 'in') ? sendJson(response, 200, { ok: true }) : sendJson(response, 404, { error: 'Already answered' })
    }

    if (route === 'recommended' && method === 'GET') {
      return sendJson(response, 200, { rows: await this.hooks.recommendations() })
    }

    if (route === 'control' && method === 'POST') {
      const { action } = await readJson(request)
      const command = REMOTE_COMMANDS.find((known) => known === action)
      if (!command) return sendJson(response, 400, { error: 'Unknown button' })
      this.hooks.control(command)
      return sendJson(response, 200, { ok: true })
    }

    if (route === 'key' && method === 'GET') {
      const songId = (url.searchParams.get('songId') ?? '').slice(0, 64)
      return sendJson(response, 200, { key: this.hooks.rememberedKey(url.searchParams.get('singer') ?? '', songId) })
    }

    if (parts[2] === 'queue' && parts.length === 5 && parts[4] === 'key' && method === 'POST') {
      const { key } = await readJson(request)
      if (typeof key !== 'number' || !Number.isInteger(key) || Math.abs(key) > 6) return sendJson(response, 400, { error: 'The key must be between -6 and +6' })
      return this.hooks.setOwnKey(parts[3], key, owner) ? sendJson(response, 200, { ok: true }) : sendJson(response, 403, { error: 'Not yours to change' })
    }

    if (parts[2] === 'queue' && parts.length === 5 && parts[4] === 'move' && method === 'POST') {
      const { to } = await readJson(request)
      if (typeof to !== 'number' || !Number.isInteger(to)) return sendJson(response, 400, { error: 'Bad position' })
      this.hooks.moveInQueue(parts[3], to)
      return sendJson(response, 200, { ok: true })
    }

    if (parts[2] === 'queue' && parts.length === 4 && method === 'DELETE') {
      return this.hooks.removeOwn(parts[3], owner) ? sendJson(response, 200, { ok: true }) : sendJson(response, 403, { error: 'Not yours to remove' })
    }

    sendJson(response, 404, { error: 'Not found' })
  }
}
