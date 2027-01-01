/**
 * The computer's end of the direct link (experimental; see src/shared/directLink.ts).
 *
 * A phone using the remote through the internet relay may offer to send its
 * microphone readings straight here over the home network. The window is the
 * part of the app that can hold such a link, so the offer is passed to it: it
 * answers, and hands every reading that then arrives to the app, which treats
 * it exactly as one that came the usual way.
 */
import { candidateCount, DIRECT_CHANNEL, localCandidatesOnly, MAX_DIRECT_PHONES, readingsFrom, withoutAddresses } from '@shared/directLink'

/** A link that has not formed this long after the offer never will: the phone is on another network. */
const GIVE_UP_AFTER = 15_000

/** Start answering offers. Returns a function that stops, and closes every link. */
export function answerDirectLinks(): () => void {
  /** One link for each phone, by the id the phone made up for itself. */
  const links = new Map<string, RTCPeerConnection>()
  const close = (client: string, link: RTCPeerConnection): void => {
    link.close()
    if (links.get(client) === link) links.delete(client)
  }

  const answer = async (client: string, offer: string): Promise<string | null> => {
    // The computer only reaches out to addresses on a local network. An offer with none cannot lead anywhere.
    const local = localCandidatesOnly(offer)
    if (!client || candidateCount(local) === 0) return null
    const old = links.get(client)
    if (old) close(client, old)
    if (links.size >= MAX_DIRECT_PHONES) return null

    // No servers to ask the way: only a phone on this network can be reached, which is the point.
    const link = new RTCPeerConnection({ iceServers: [] })
    links.set(client, link)
    const giveUp = window.setTimeout(() => link.connectionState !== 'connected' && close(client, link), GIVE_UP_AFTER)
    link.addEventListener('connectionstatechange', () => {
      if (link.connectionState === 'connected') clearTimeout(giveUp)
      if (link.connectionState === 'failed' || link.connectionState === 'closed') close(client, link)
    })
    link.addEventListener('datachannel', ({ channel }) => {
      if (channel.label !== DIRECT_CHANNEL) return channel.close()
      channel.addEventListener('message', (event) => {
        const readings = readingsFrom(event.data)
        // The phone is named by whoever made the offer, never by anything in the message.
        if (readings) window.utabako.directMic(client, readings)
      })
    })
    try {
      await link.setRemoteDescription({ type: 'offer', sdp: local })
      await link.setLocalDescription(await link.createAnswer())
      // The answer says who the computer is (its fingerprint) but not where: see the shared file for why.
      return withoutAddresses(link.localDescription?.sdp ?? '')
    } catch {
      clearTimeout(giveUp)
      close(client, link)
      return null
    }
  }

  const stop = window.utabako.onDirectOffer((id, client, sdp) => {
    void answer(client, sdp).then((description) => window.utabako.answerDirect(id, description))
  })
  return () => {
    stop()
    for (const [client, link] of links) close(client, link)
  }
}
