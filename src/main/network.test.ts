import type os from 'node:os'
import { describe, expect, it } from 'vitest'
import { candidates, pickAddress, rank } from './network'

const v4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal, netmask: '255.255.255.0', mac: '', cidr: null }) as os.NetworkInterfaceInfo

describe('choosing the address for the QR code', () => {
  // A Windows PC on Ethernet that also has WSL and VirtualBox: the case that sent phones nowhere.
  const windows = {
    'vEthernet (WSL)': [v4('172.28.112.1')],
    'VirtualBox Host-Only Network': [v4('192.168.56.1')],
    Ethernet: [v4('192.168.1.40')],
    'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)],
  }

  it('prefers a real adapter over a virtual one, whatever order the system lists them in', () => {
    expect(candidates(windows).map((each) => each.address)).toEqual(['192.168.1.40', '192.168.56.1', '172.28.112.1'])
    expect(pickAddress(candidates(windows), null)).toBe('192.168.1.40')
  })
  it('takes the adapter the system routes through when that is an ordinary one', () => {
    const two = { 'Wi-Fi': [v4('192.168.1.7')], Ethernet: [v4('10.0.0.5')] }
    expect(pickAddress(candidates(two), '10.0.0.5')).toBe('10.0.0.5')
    expect(pickAddress(candidates(two), null)).toBe('192.168.1.7')
  })
  it('does not follow the route onto a VPN', () => {
    const vpn = { 'Wi-Fi': [v4('192.168.1.7')], Tailscale: [v4('100.101.102.103')], utun4: [v4('10.8.0.2')] }
    expect(pickAddress(candidates(vpn), '100.101.102.103')).toBe('192.168.1.7')
    expect(pickAddress(candidates(vpn), '10.8.0.2')).toBe('192.168.1.7')
  })
  it('leaves out addresses no phone can reach', () => {
    expect(rank({ name: 'Ethernet', address: '169.254.10.2' })).toBe(0)
    expect(candidates({ Ethernet: [v4('169.254.10.2')], lo: [v4('127.0.0.1', true)] })).toEqual([])
    expect(pickAddress([], null)).toBe('127.0.0.1')
  })
  it('still uses a virtual adapter when it is the only one', () => {
    expect(pickAddress(candidates({ 'vEthernet (External)': [v4('192.168.1.9')] }), null)).toBe('192.168.1.9')
  })
})
