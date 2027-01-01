/**
 * The computer's end of a watch party (see src/shared/watchParty.ts).
 *
 * While a party is on, this window's own picture and the app's own sound are
 * captured once, and sent to each viewer over a link of their own. A viewer's
 * browser asks for a link through the relay; the app passes the offer here,
 * because the window is the part of the app that has WebRTC and the picture
 * is its own. Nothing of the picture or sound goes anywhere but down those links.
 *
 * What is captured is decided by the app, not here: it hands over this window
 * and this window's sound and nothing else (see `setDisplayMediaRequestHandler`
 * in src/main/index.ts), and only while a party is on.
 */
import {
  changeViewer,
  fromViewer,
  micShare,
  partyAllowsMonitor,
  musicSound,
  refusalFor,
  WATCH_AUDIO_BITS,
  WATCH_CHANNEL,
  WATCH_FRAMES,
  WATCH_HEIGHT,
  WATCH_VIDEO_BITS,
  WATCH_WIDTH,
  withoutViewer,
  withViewer,
  type Goodbye,
  type IceServer,
  type Viewer,
  type WatchInfo,
  type WatchReply,
} from '@shared/watchParty'
import { fromFeedViewer, STAGE_CHANNEL, type FeedPong } from '@shared/stageFeed'
import { loadMicDevices, MIC_CHANGED, openMicStream } from './audio/micDevice'
import { MONITOR_LIVE, monitorLive, setMonitorAllowed } from './audio/monitor'
import { hostClock, stageFeed } from './stageFeed'

/** How long this end looks for its own addresses before answering, in ms. */
const GATHER_WITHIN = 2500
/** A link that has not formed this long after the answer never will. */
const GIVE_UP_AFTER = 30_000
/** After saying goodbye, how long the link is left open so the word gets through. */
const GOODBYE_MS = 250
/** A viewer drawing the screen itself who has this much waiting to be sent is behind: frames are left out until it catches up. */
const FEED_BACKLOG = 64_000

export interface PartyState {
  /** `off`: no party. `starting`: being set up. `on`: the window is being shared. */
  phase: 'off' | 'starting' | 'on'
  /** The link to send, while a party is on. */
  url: string | null
  /** The app's line to the relay. Viewers can only join while it is `on`. */
  relay: WatchInfo['relay']
  viewers: Viewer[]
  /** Whether the singers' microphones are part of the sound. */
  voice: boolean
  /** Why the last attempt to start, or to add the microphones, came to nothing. */
  error: 'cloud' | 'capture' | 'voice' | null
  /** Whether the party's dialog is open. */
  dialog: boolean
}

interface Link {
  peer: RTCPeerConnection
  channel: RTCDataChannel | null
  giveUp: number
  /** For a viewer who draws the screen: stops the singing screen's readings going to them. */
  unfeed: (() => void) | null
}

class WatchParty {
  private state: PartyState = { phase: 'off', url: null, relay: 'off', viewers: [], voice: false, error: null, dialog: false }
  private readonly listeners = new Set<() => void>()
  private servers: IceServer[] = []
  /** What was captured: this window's picture and the app's sound. */
  private capture: MediaStream | null = null
  /** The sound being sent: the app's own, or that with the microphones mixed in. */
  private sound: MediaStreamTrack | null = null
  private mixer: { context: AudioContext; mics: MediaStream[]; voices: GainNode } | null = null
  /** Counts changes to the microphones' place in the sound, and every ending, so a slow one that was overtaken stops. */
  private voiceTurn = 0
  private readonly links = new Map<string, Link>()
  /** Viewers the host removed: they stay out for the rest of this party. */
  private readonly removed = new Set<string>()

  constructor() {
    window.utabako.onWatchOffer?.((id, client, name, sdp) => {
      void this.answer(client, name, sdp).then((reply) => window.utabako.answerWatch(id, reply))
    })
    // A viewer left; or the host removed their phone, which ends their watching as well
    // (for the rest of the party if they were blocked, until they are let back in otherwise).
    window.utabako.onWatchBye?.((client, removed) => (removed === 'blocked' ? this.remove(client) : this.drop(client, removed ? 'removed' : undefined)))
    window.utabako.onWatchParty?.((info) => {
      // The app ended the party (Open Karaoke cloud was switched off): stop sending at once.
      if (!info.on && this.state.phase === 'on') this.tearDown('ended')
      this.set({ relay: info.relay })
    })
    // A window that has just loaded is sharing nothing, whatever the app remembers.
    void window.utabako.stopWatchParty?.().then((info) => this.set({ relay: info.relay }))
    // The microphones in the mix follow the ones chosen for singing.
    window.addEventListener(MIC_CHANGED, () => void (this.state.voice && this.setVoice(true)))
    // While the app plays the singers' voices itself, its own sound already carries them: they are not added again.
    window.addEventListener(MONITOR_LIVE, () => this.mixer?.voices.gain.setTargetAtTime(micShare(monitorLive()), this.mixer.context.currentTime, 0.02))
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  read = (): PartyState => this.state

  private set(change: Partial<PartyState>): void {
    this.state = { ...this.state, ...change }
    // Everything the app plays is sent to viewers: the singers' voices are played here only if they were to be sent.
    setMonitorAllowed(partyAllowsMonitor(this.state.phase !== 'off', this.state.voice))
    for (const listener of this.listeners) listener()
  }

  /** The app's sound as picked up for the party (before any microphones are mixed in), while one is on. */
  get captured(): MediaStreamTrack | null {
    return this.capture?.getAudioTracks()[0] ?? null
  }

  /** Open or close the party's dialog. */
  show(open: boolean): void {
    this.set({ dialog: open, error: open ? this.state.error : null })
  }

  /** Start a party: ask the app for a link, then capture this window. Call from a click. */
  async start(): Promise<void> {
    if (this.state.phase !== 'off') return
    this.set({ phase: 'starting', error: null })
    const info = await window.utabako.startWatchParty()
    if (!info.on) return this.set({ phase: 'off', error: 'cloud', relay: info.relay })
    this.set({ relay: info.relay })
    try {
      // The app answers this with its own window and its own sound; there is no picker and no other choice.
      const capture = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: WATCH_WIDTH }, height: { max: WATCH_HEIGHT }, frameRate: { max: WATCH_FRAMES } },
        // The sound is music: none of the clean-up meant for voices in a call.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      const [picture] = capture.getVideoTracks()
      const [sound] = capture.getAudioTracks()
      if (!picture) throw new Error('No picture')
      picture.contentHint = 'motion' // lyrics that keep time matter more than the last bit of sharpness
      if (sound) sound.contentHint = 'music'
      // If the capture stops underneath us, the party is over rather than silently frozen.
      picture.addEventListener('ended', () => void this.stop())
      this.capture = capture
      this.sound = sound ?? null
    } catch {
      await window.utabako.stopWatchParty()
      return this.set({ phase: 'off', error: 'capture' })
    }
    this.servers = info.servers
    this.removed.clear()
    // (The relay's state is not taken from `info`: it may have changed while the window was being captured.)
    this.set({ phase: 'on', url: info.url, viewers: [], voice: false })
  }

  /** End the party: every viewer is told, the link stops working, and nothing more is captured. */
  async stop(): Promise<void> {
    if (this.state.phase === 'off') return
    this.tearDown('ended')
    await window.utabako.stopWatchParty()
  }

  /** Remove one viewer. They stay out until this party ends. */
  remove(id: string): void {
    this.removed.add(id)
    this.drop(id, 'removed')
  }

  /** Put the singers' microphones into the sound that is sent, or take them out. */
  async setVoice(on: boolean): Promise<void> {
    if (this.state.phase !== 'on' || !this.capture) return
    const plain = this.capture.getAudioTracks()[0] ?? null
    const turn = ++this.voiceTurn
    this.closeMixer()
    let sending = plain
    let failed = false
    if (on) {
      try {
        const chosen = loadMicDevices()
        const opened = await Promise.allSettled((chosen.length ? chosen : ['']).map((id) => openMicStream(id)))
        const mics = opened.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []))
        // Switched off again, or the party ended, while the microphones were opening: they are let go, unheard.
        if (turn !== this.voiceTurn || mics.length < opened.length) {
          for (const mic of mics) mic.getTracks().forEach((track) => track.stop())
          if (turn !== this.voiceTurn) return
          throw new Error('A microphone could not be opened')
        }
        // Mixed here, and sent; never played through this computer's speakers.
        const context = new AudioContext()
        const out = context.createMediaStreamDestination()
        if (plain) context.createMediaStreamSource(new MediaStream([plain])).connect(out)
        const voices = new GainNode(context, { gain: micShare(monitorLive()) })
        voices.connect(out)
        for (const mic of mics) context.createMediaStreamSource(mic).connect(voices)
        void context.resume()
        this.mixer = { context, mics, voices }
        sending = out.stream.getAudioTracks()[0] ?? plain
        if (sending) sending.contentHint = 'music'
      } catch {
        failed = true
      }
    }
    this.sound = sending
    for (const { peer } of this.links.values()) {
      for (const sender of peer.getSenders()) if (sender.track?.kind === 'audio' && sending) void sender.replaceTrack(sending).catch(() => undefined)
    }
    this.set({ voice: on && !failed, error: failed ? 'voice' : null })
  }

  private closeMixer(): void {
    const mixer = this.mixer
    this.mixer = null
    if (!mixer) return
    for (const mic of mixer.mics) mic.getTracks().forEach((track) => track.stop())
    void mixer.context.close().catch(() => undefined)
  }

  /** Stop sending to everyone and let the capture go. */
  private tearDown(why: Goodbye['why']): void {
    for (const id of [...this.links.keys()]) this.drop(id, why)
    this.voiceTurn++
    this.closeMixer()
    this.capture?.getTracks().forEach((track) => track.stop())
    this.capture = this.sound = null
    this.set({ phase: 'off', url: null, viewers: [], voice: false })
  }

  /** Let one viewer's link go, saying why first if there is something to say. */
  private drop(id: string, why?: Goodbye['why']): void {
    const link = this.links.get(id)
    this.links.delete(id)
    if (this.state.viewers.some((viewer) => viewer.id === id)) this.set({ viewers: withoutViewer(this.state.viewers, id) })
    if (!link) return
    clearTimeout(link.giveUp)
    link.unfeed?.()
    link.unfeed = null
    if (why && link.channel?.readyState === 'open') {
      try {
        link.channel.send(JSON.stringify({ t: 'bye', why } satisfies Goodbye))
      } catch {
        // it is closing anyway
      }
      window.setTimeout(() => link.peer.close(), GOODBYE_MS)
    } else link.peer.close()
  }

  /** Send the singing screen's readings down a viewer's channel, and tell them the time when they ask. */
  private feed(client: string, link: Link, channel: RTCDataChannel): void {
    const send = (parts: string[], light: boolean): void => {
      if (channel.readyState !== 'open' || (light && channel.bufferedAmount > FEED_BACKLOG)) return
      try {
        for (const part of parts) channel.send(part)
      } catch {
        // the link is going; the viewer's page asks again by itself
      }
    }
    const start = (): void => {
      if (this.links.get(client) !== link || link.unfeed) return
      link.unfeed = stageFeed.join(send)
    }
    if (channel.readyState === 'open') start()
    else channel.addEventListener('open', start)
    channel.addEventListener('close', () => {
      link.unfeed?.()
      link.unfeed = null
    })
    channel.addEventListener('message', (event) => {
      const ping = fromFeedViewer(event.data)
      if (ping) send([JSON.stringify({ t: 'pong', c: ping.c, h: hostClock() } satisfies FeedPong)], false)
    })
  }

  /** Answer a viewer's offer with this end of a link, or with why not. */
  private async answer(client: string, name: string, offer: string): Promise<WatchReply> {
    const capture = this.capture
    if (this.state.phase !== 'on' || !capture) return { refused: 'over' }
    const refusal = refusalFor(this.state.viewers, this.removed, client)
    if (refusal) return { refused: refusal }
    // A viewer asking again (their network changed, or the link dropped) starts afresh.
    this.drop(client)

    // A viewer who asks for sound and no picture draws the singing screen itself, from what it is told (see ./stageFeed).
    const drawn = !/^m=video /m.test(offer)
    const peer = new RTCPeerConnection({ iceServers: this.servers })
    const link: Link = {
      peer,
      channel: null,
      unfeed: null,
      giveUp: window.setTimeout(() => peer.connectionState !== 'connected' && this.links.get(client) === link && this.drop(client), GIVE_UP_AFTER),
    }
    this.links.set(client, link)
    this.set({ viewers: withViewer(this.state.viewers, { id: client, name, state: 'connecting', delayMs: null, approximate: false, drawn }) })

    peer.addEventListener('connectionstatechange', () => {
      if (this.links.get(client) !== link) return
      const state = peer.connectionState
      if (state === 'connected') {
        clearTimeout(link.giveUp)
        this.set({ viewers: changeViewer(this.state.viewers, client, { state: 'watching' }) })
      } else if (state === 'disconnected') this.set({ viewers: changeViewer(this.state.viewers, client, { state: 'lost' }) })
      // Failed for good (this computer's network changed, or theirs): their page asks again by itself.
      else if (state === 'failed' || state === 'closed') this.drop(client)
    })
    peer.addEventListener('datachannel', ({ channel }) => {
      if (channel.label === STAGE_CHANNEL && drawn) return this.feed(client, link, channel)
      if (channel.label !== WATCH_CHANNEL) return channel.close()
      link.channel = channel
      channel.addEventListener('message', (event) => {
        const report = fromViewer(event.data)
        // The viewer is named by whoever made the offer, never by anything in the message.
        if (report && this.links.get(client) === link) this.set({ viewers: changeViewer(this.state.viewers, client, { delayMs: report.ms, approximate: report.approx }) })
      })
    })

    try {
      await peer.setRemoteDescription({ type: 'offer', sdp: offer })
      // The picture and the sound go out as one stream, which is what keeps the two in step at the far end.
      const sending = new MediaStream([...(drawn ? [] : capture.getVideoTracks()), ...(this.sound ? [this.sound] : [])])
      for (const track of sending.getTracks()) peer.addTrack(track, sending)
      // This end only ever sends: nothing a viewer's browser offered is taken in.
      for (const transceiver of peer.getTransceivers()) transceiver.direction = transceiver.sender.track ? 'sendonly' : 'inactive'
      const answer = await peer.createAnswer()
      await peer.setLocalDescription({ type: 'answer', sdp: musicSound(answer.sdp ?? '') })
      for (const sender of peer.getSenders()) {
        if (!sender.track) continue
        const settings = sender.getParameters()
        for (const encoding of settings.encodings) encoding.maxBitrate = sender.track.kind === 'video' ? WATCH_VIDEO_BITS : WATCH_AUDIO_BITS
        if (sender.track.kind === 'video') settings.degradationPreference = 'balanced'
        await sender.setParameters(settings).catch(() => undefined)
      }
      await gathered(peer)
      if (this.links.get(client) !== link) return { refused: 'busy' }
      // Unlike the microphone's direct link, this answer lists this computer's addresses: a viewer in
      // another home has no other way to reach it. The host is told so before starting.
      return { sdp: peer.localDescription?.sdp ?? '' }
    } catch {
      if (this.links.get(client) === link) this.drop(client)
      return { refused: 'busy' }
    }
  }
}

/** Resolves once this end has found its own addresses, or has looked for long enough. */
function gathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      peer.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = (): void => void (peer.iceGatheringState === 'complete' && done())
    const timer = window.setTimeout(done, GATHER_WITHIN)
    peer.addEventListener('icegatheringstatechange', check)
  })
}

/** The one watch party this window can hold. */
export const watchParty = new WatchParty()
