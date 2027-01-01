/**
 * The waiting room: "Ask before letting phones join".
 *
 * With it on, scanning the code is a request, not an entry. The phone waits;
 * the computer (or, if the host allows, anyone already in) lets it in or turns
 * it away. Until it is let in, a phone is told nothing about the party.
 *
 * This is the list itself and its rules, with no network in it: who is in,
 * who is waiting, who is blocked, and how often a phone may ask. The app's
 * server (src/main/server.ts) asks it about every request a phone makes, over
 * the home network and through the internet link alike: both kinds of request
 * end up at that one server, so one list covers both.
 *
 * A phone is known by the id it made for itself and keeps to itself: that id
 * is its pass. The list lives as long as the app runs; a new party (the app
 * started again) starts with nobody let in.
 */

/** A request nobody answers lapses after this long. */
export const LAPSE_MS = 3 * 60_000
/** A phone may ask this many times… */
export const MOST_ASKS = 3
/** …within this long, then has to wait it out. */
export const ASK_WINDOW_MS = 10 * 60_000
/** The most requests shown at once; more than that and the newest are not taken until some are answered. */
export const MOST_WAITING = 30
/**
 * The most requests at the door from one place (one address on the home network) at a time.
 * A phone's id is whatever it says it is, so without this one device could fill the door with made-up phones.
 */
export const MOST_PER_SOURCE = 5

/** Where a phone stands. */
export type Standing =
  /** Let in (or the waiting room is off): everything works. */
  | 'in'
  /** Asked, and not answered yet. */
  | 'waiting'
  /** Turned away, or its request lapsed: it may ask again. */
  | 'away'
  /** It has asked too often and must wait before asking again. */
  | 'slow down'
  /** Blocked by the host: it cannot ask. */
  | 'blocked'

/** Someone at the door, as the computer (and guests, if allowed) is shown them. */
export interface Knock {
  /** Names this request to whoever answers it. Not the phone's id: that stays between the phone and the computer. */
  key: string
  /** The name the phone gave; empty if it gave none. */
  name: string
}

interface Waiting {
  key: string
  name: string
  since: number
  /** Where the request came from, when that is known (see `knock`). */
  source: string | null
}

export class WaitingRoom {
  /** Whether phones have to ask. Off: everyone who is not blocked is in. */
  ask = false
  private readonly admitted = new Set<string>()
  private readonly waiting = new Map<string, Waiting>()
  private readonly blocked = new Set<string>()
  /** When each phone asked lately, to keep one from asking over and over. */
  private readonly asks = new Map<string, number[]>()
  private nextKey = 1

  /** @param makeKey makes the name a request is answered by (random in the app; counted in tests) */
  constructor(private readonly makeKey: () => string = () => `k${this.nextKey++}`) {}

  /**
   * Switch asking on or off. Switching it on mid-party leaves everyone
   * already connected in: `present` is who that is.
   */
  setAsk(on: boolean, present: Iterable<string> = []): void {
    if (on && !this.ask) for (const id of present) if (!this.blocked.has(id)) this.admitted.add(id)
    if (!on) this.waiting.clear()
    this.ask = on
  }

  /** Where a phone stands now, without changing anything. */
  standing(id: string, now: number): Standing {
    if (this.blocked.has(id)) return 'blocked'
    if (!this.ask || this.admitted.has(id)) return 'in'
    this.lapse(now)
    if (this.waiting.has(id)) return 'waiting'
    return this.recentAsks(id, now).length >= MOST_ASKS ? 'slow down' : 'away'
  }

  /**
   * A phone arrives and asks to be let in (it opens its live connection).
   * @param source where the request came from, if that can be told apart: the phone's address on the
   *               home network. Phones coming through the internet link all arrive by the same road,
   *               so for them it is null and only the overall limit applies.
   * @returns where that leaves it; `added` is true when this put a new request at the door
   */
  knock(id: string, name: string, now: number, source: string | null = null): { standing: Standing; added: boolean } {
    const before = this.standing(id, now)
    if (before === 'waiting') {
      // The same phone again (a reload, a second tab): the one request stands, with its latest name.
      this.waiting.get(id)!.name = name
      return { standing: 'waiting', added: false }
    }
    if (before !== 'away') return { standing: before, added: false }
    if (this.waiting.size >= MOST_WAITING) return { standing: 'slow down', added: false }
    if (source != null && [...this.waiting.values()].filter((request) => request.source === source).length >= MOST_PER_SOURCE) return { standing: 'slow down', added: false }
    this.prune(now)
    this.asks.set(id, [...this.recentAsks(id, now), now])
    this.waiting.set(id, { key: this.makeKey(), name, since: now, source })
    return { standing: 'waiting', added: true }
  }

  /** The phone gave a new name while waiting. */
  rename(id: string, name: string): void {
    const request = this.waiting.get(id)
    if (request) request.name = name
  }

  /** Everyone at the door, longest-waiting first. */
  door(now: number): Knock[] {
    this.lapse(now)
    return [...this.waiting.values()].map(({ key, name }) => ({ key, name }))
  }

  /**
   * Answer a request. @returns the phone it was, or null if there is no such request (already answered, or lapsed)
   */
  answer(key: string, letIn: boolean, now: number): string | null {
    this.lapse(now)
    for (const [id, request] of this.waiting) {
      if (request.key !== key) continue
      this.waiting.delete(id)
      if (letIn) this.admitted.add(id)
      return id
    }
    return null
  }

  /** Let in everyone at the door. @returns the phones that were */
  letEveryoneIn(now: number): string[] {
    this.lapse(now)
    const ids = [...this.waiting.keys()]
    for (const id of ids) this.admitted.add(id)
    this.waiting.clear()
    return ids
  }

  /**
   * A waiting phone went away without an answer (its page was closed): its request leaves the
   * door, and does not count as one of its asks, so coming back later is not held against it.
   * @returns whether there was a request to drop
   */
  leave(id: string): boolean {
    if (!this.waiting.delete(id)) return false
    const asks = this.asks.get(id)
    if (asks?.length) asks.pop()
    return true
  }

  /** Put a phone back outside. It may ask again. */
  remove(id: string): void {
    this.admitted.delete(id)
    this.waiting.delete(id)
  }

  /** Keep a phone out for the rest of the party: it cannot even ask. */
  block(id: string): void {
    this.remove(id)
    this.blocked.add(id)
  }

  isBlocked(id: string): boolean {
    return this.blocked.has(id)
  }

  /** Requests nobody answered in time are dropped. @returns the phones whose requests lapsed just now */
  lapse(now: number): string[] {
    const gone: string[] = []
    for (const [id, request] of this.waiting) {
      if (now - request.since < LAPSE_MS) continue
      this.waiting.delete(id)
      gone.push(id)
    }
    return gone
  }

  /** Forget the asks of phones that have not asked for a while, so the record cannot grow without end. */
  private prune(now: number): void {
    if (this.asks.size < 500) return
    for (const [id, asks] of this.asks) if (!asks.some((at) => now - at < ASK_WINDOW_MS)) this.asks.delete(id)
  }

  private recentAsks(id: string, now: number): number[] {
    return (this.asks.get(id) ?? []).filter((at) => now - at < ASK_WINDOW_MS)
  }
}
