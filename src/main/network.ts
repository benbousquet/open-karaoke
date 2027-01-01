/**
 * Which of this computer's addresses a phone on the same network can reach.
 *
 * A computer often has several: Wi-Fi or Ethernet, and beside those the
 * make-believe networks of a VPN, WSL, Hyper-V, Docker or a virtual machine.
 * A QR code that points at one of those leads a phone nowhere, which on
 * Windows (where such adapters are common) looked like "the remote is broken".
 */
import dgram from 'node:dgram'
import os from 'node:os'

export interface Candidate {
  /** The adapter's name as the system gives it ("Wi-Fi", "en0", "vEthernet (WSL)"). */
  name: string
  address: string
}

/** Adapters that are not a way onto the home network. */
const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|wireguard|tunnel|bluetooth|^(utun|tun|tap|br-|veth|awdl|llw|bridge|vmnet|docker)/i

/** How likely an address is to be the home network's, higher is better; 0 means never. */
export function rank({ name, address }: Candidate): number {
  const [a, b] = address.split('.').map(Number)
  if (a === 127 || (a === 169 && b === 254)) return 0 // this computer only, or no network found
  let score = 1
  // Home routers hand out these; 192.168 is by far the commonest.
  if (a === 192 && b === 168) score = 4
  else if (a === 10) score = 3
  else if (a === 172 && b >= 16 && b <= 31) score = 2
  // 100.64-127 is what VPNs such as Tailscale use: reachable only through the VPN.
  if (a === 100 && b >= 64 && b <= 127) score = 0.5
  // A virtual adapter can still be the only one, so it is ranked last rather than ruled out.
  return VIRTUAL.test(name) ? score * 0.1 : score
}

/** Every address a phone might reach, best first. */
export function candidates(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): Candidate[] {
  const found: Candidate[] = []
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const each of addresses ?? []) {
      if (each.family === 'IPv4' && !each.internal) found.push({ name, address: each.address })
    }
  }
  return found.filter((each) => rank(each) > 0).sort((a, b) => rank(b) - rank(a))
}

/**
 * The address to put in the QR code.
 *
 * `routed` is the address the system itself uses to reach the outside world
 * (see `routedAddress`). That is the truest answer when it is an ordinary
 * adapter; when it belongs to a VPN, the best-ranked adapter is used instead.
 */
export function pickAddress(found: Candidate[], routed: string | null): string {
  const viaRoute = found.find((each) => each.address === routed)
  if (viaRoute && rank(viaRoute) >= 1) return viaRoute.address
  return found[0]?.address ?? '127.0.0.1'
}

/**
 * The address this computer would send from to reach the internet, or null
 * when it has no way out. Nothing is sent: "connecting" a UDP socket only asks
 * the system which adapter it would use.
 */
export function routedAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4')
    const done = (address: string | null) => {
      socket.close()
      resolve(address)
    }
    socket.once('error', () => done(null))
    // 192.0.2.1 is an address set aside for examples; no such machine exists.
    socket.connect(53, '192.0.2.1', () => {
      try {
        done(socket.address().address)
      } catch {
        done(null)
      }
    })
  })
}

let routed: string | null = null

/** Find out which adapter leads out. Worth calling at start and whenever the address is about to be shown. */
export async function learnRoute(): Promise<void> {
  routed = await routedAddress()
}

/** This computer's address on the local network, e.g. 192.168.1.20. */
export function lanAddress(): string {
  return pickAddress(candidates(), routed)
}

/** The other addresses a phone could try, best first, without the one in use. */
export function otherAddresses(): string[] {
  const inUse = lanAddress()
  return candidates()
    .map((each) => each.address)
    .filter((address) => address !== inUse)
}
