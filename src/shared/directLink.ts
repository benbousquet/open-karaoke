/**
 * The direct link (experimental): a phone's microphone readings sent straight
 * to the computer over the home network, instead of through the internet relay.
 *
 * Through the relay the remote is a proper https page, which is what lets a
 * phone lend its microphone without a certificate warning. But the readings
 * then travel out to the internet and back, about a sixth of a second late.
 * A WebRTC data channel lets that same page talk to the computer directly,
 * when the two are on one network: browsers allow it from an https page, and
 * it needs no certificate.
 *
 * The two ends are introduced by one request the relay already carries: the
 * phone posts an "offer" to `/api/<code>/direct` and gets an "answer" back.
 * Only microphone readings use the link. Everything else the remote does
 * still goes the usual way, and so do the readings whenever no link forms.
 *
 * Two rules keep the introduction from giving anything away:
 *  - The computer's answer never lists its own addresses. (A phone that is
 *    not on this network is not told the computer's local address; see
 *    `phoneState` in src/main/server.ts.) The computer reaches out to the
 *    phone's address instead, and the phone learns the computer's only when a
 *    packet from it arrives, which means they share a network.
 *  - The computer only ever reaches out to addresses on a local network, so
 *    an offer cannot be used to make it send packets to somewhere on the internet.
 *
 * This file is shared by the app's window (the computer's end), the app's
 * server (which checks the offer) and the phone remote.
 */
import type { PhoneMicReading } from './types'

/** The name of the one channel the link carries. */
export const DIRECT_CHANNEL = 'mic'
/** The longest offer or answer passed along, in characters. A data-only one is a fraction of this. */
export const MAX_DESCRIPTION = 16_384
/** How many phones may hold a direct link at once. */
export const MAX_DIRECT_PHONES = 8
/** The longest message a phone may send down the link, in characters, and the most readings in one. */
export const MAX_DIRECT_MESSAGE = 4096
export const MAX_READINGS = 20

/** Whether a session description is a plausible offer of a data channel and nothing else (no sound or video). */
export function isDataOffer(sdp: unknown): sdp is string {
  return typeof sdp === 'string' && sdp.length <= MAX_DESCRIPTION && sdp.startsWith('v=0') && /^m=application /m.test(sdp) && !/^m=(audio|video) /m.test(sdp)
}

/**
 * Whether an address in an offer is one on a local network: a private or
 * link-local address, or the made-up `.local` name browsers use to keep the
 * real one to themselves.
 */
export function isLocalAddress(address: string): boolean {
  const name = address.toLowerCase()
  if (/^[a-z0-9-]+\.local$/.test(name)) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (v4.slice(1).some((part) => Number(part) > 255)) return false
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  // IPv6: link-local (fe80::/10) and unique local (fc00::/7).
  return /^fe[89ab][0-9a-f]:/.test(name) || /^f[cd][0-9a-f]{2}:/.test(name)
}

const lines = (sdp: string): string[] => sdp.split(/\r?\n/)

/** The address a candidate line names: `a=candidate:<id> <part> <udp|tcp> <priority> <address> <port> typ …`. */
const candidateAddress = (line: string): string => line.split(' ')[4] ?? ''

/** An offer with only the addresses on a local network left in it. */
export function localCandidatesOnly(sdp: string): string {
  return lines(sdp)
    .filter((line) => !line.startsWith('a=candidate:') || isLocalAddress(candidateAddress(line)))
    .join('\r\n')
}

/** How many addresses a description lists. */
export const candidateCount = (sdp: string): number => lines(sdp).filter((line) => line.startsWith('a=candidate:')).length

/**
 * A description with every address taken out: the candidates themselves, and
 * the "connection" line, which would otherwise repeat the first of them.
 */
export function withoutAddresses(sdp: string): string {
  return lines(sdp)
    .filter((line) => !line.startsWith('a=candidate:') && line !== 'a=end-of-candidates')
    .map((line) => (line.startsWith('c=IN ') ? 'c=IN IP4 0.0.0.0' : line))
    .join('\r\n')
}

/**
 * The readings in a message a phone sent down the link, made safe: numbers in
 * range and nothing else. Null for anything that is not a list of readings.
 * (The same limits as the `mic` request in src/main/server.ts.)
 */
export function readingsFrom(message: unknown): PhoneMicReading[] | null {
  if (typeof message !== 'string' || message.length > MAX_DIRECT_MESSAGE) return null
  let list: unknown
  try {
    list = JSON.parse(message)
  } catch {
    return null
  }
  return Array.isArray(list) ? cleanReadings(list) : null
}

/** Readings from anywhere outside the app, made safe. */
export function cleanReadings(list: unknown[]): PhoneMicReading[] {
  return list.slice(0, MAX_READINGS).map((reading): PhoneMicReading => {
    const { midi, level } = (reading ?? {}) as Record<string, unknown>
    return {
      midi: typeof midi === 'number' && midi > 20 && midi < 110 ? midi : null,
      level: typeof level === 'number' ? Math.min(Math.max(level, 0), 1) : 0,
    }
  })
}
