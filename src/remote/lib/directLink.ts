/**
 * The phone's end of the direct link (experimental; see src/shared/directLink.ts).
 *
 * When the remote was opened through the internet link, microphone readings
 * normally travel out to the internet and back. With this switched on, the
 * phone asks the computer for a connection straight across the Wi-Fi and,
 * if one forms, sends its readings down that instead. If none forms, or it
 * drops, nothing is lost: readings go the usual way.
 */
import { DIRECT_CHANNEL } from '@shared/directLink'
import type { PhoneMicReading } from '@shared/types'

/** `off`: not asked for. `trying`: being set up. `on`: readings go direct. `failed`: tried, and fell back. */
export type DirectState = 'off' | 'trying' | 'on' | 'failed'

/** How long the phone waits to learn its own addresses, and then for the link to form, in ms. */
const GATHER_WITHIN = 2500
const CONNECT_WITHIN = 10_000

export class DirectLink {
  state: DirectState = 'off'
  private link: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  /** Counts connects and closes, so a connect that was overtaken while it waited stops. */
  private turn = 0
  private readonly watchers = new Set<(state: DirectState) => void>()

  /** `introduce` passes the phone's offer to the computer and gives back its answer, or null. */
  constructor(private readonly introduce: (offer: string) => Promise<string | null>) {}

  /** Whether this browser can make such a link at all. */
  static get possible(): boolean {
    return typeof RTCPeerConnection === 'function'
  }

  /** Be told whenever the state changes. */
  watch(watcher: (state: DirectState) => void): () => void {
    this.watchers.add(watcher)
    return () => this.watchers.delete(watcher)
  }

  private set(state: DirectState): void {
    if (this.state === state) return
    this.state = state
    for (const watcher of this.watchers) watcher(state)
  }

  /** Try to connect straight to the computer. Settles once it is `on` or has `failed`. */
  async connect(): Promise<void> {
    if (!DirectLink.possible || this.state === 'trying' || this.state === 'on') return
    const turn = ++this.turn
    this.set('trying')
    // No servers to ask the way: the link is only wanted when both are on one network.
    const link = new RTCPeerConnection({ iceServers: [] })
    // Readings are only worth anything fresh: a late one is dropped, not sent again.
    const channel = link.createDataChannel(DIRECT_CHANNEL, { ordered: false, maxRetransmits: 0 })
    this.link = link
    this.channel = channel
    const fail = (): void => {
      if (turn !== this.turn) return
      this.drop()
      this.set('failed')
    }
    const late = window.setTimeout(() => channel.readyState !== 'open' && fail(), GATHER_WITHIN + CONNECT_WITHIN)
    channel.addEventListener('open', () => {
      clearTimeout(late)
      if (turn === this.turn) this.set('on')
    })
    channel.addEventListener('close', fail)
    link.addEventListener('connectionstatechange', () => {
      if (link.connectionState === 'failed' || link.connectionState === 'disconnected') fail()
    })
    try {
      await link.setLocalDescription(await link.createOffer())
      await gathered(link)
      if (turn !== this.turn) return
      const answer = await this.introduce(link.localDescription?.sdp ?? '')
      if (turn !== this.turn) return
      if (!answer) return fail()
      await link.setRemoteDescription({ type: 'answer', sdp: answer })
    } catch {
      fail()
    }
  }

  /** Send readings down the link. False if there is no link: the caller then sends them the usual way. */
  send(readings: PhoneMicReading[]): boolean {
    if (this.state !== 'on' || this.channel?.readyState !== 'open') return false
    try {
      this.channel.send(JSON.stringify(readings))
      return true
    } catch {
      return false
    }
  }

  /** Let the link go. */
  close(): void {
    this.turn++
    this.drop()
    this.set('off')
  }

  private drop(): void {
    const { link, channel } = this
    this.link = this.channel = null
    channel?.close()
    link?.close()
  }
}

/** Resolves once the phone has found its own addresses, or has looked for long enough. */
function gathered(link: RTCPeerConnection): Promise<void> {
  if (link.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      link.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = (): void => void (link.iceGatheringState === 'complete' && done())
    const timer = window.setTimeout(done, GATHER_WITHIN)
    link.addEventListener('icegatheringstatechange', check)
  })
}
