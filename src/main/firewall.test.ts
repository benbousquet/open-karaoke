import { describe, expect, it } from 'vitest'
import { elevatedArgs, firewallState, openFirewall, RULE, ruleScript } from './firewall'

describe('the Windows firewall rule', () => {
  it('allows only this program, the given ports, and the local network', () => {
    const script = ruleScript('C:\\Program Files\\Open Karaoke\\Open Karaoke.exe', [4747, 4748])
    expect(script).toContain(`-DisplayName '${RULE}'`)
    expect(script).toContain("-Program 'C:\\Program Files\\Open Karaoke\\Open Karaoke.exe'")
    expect(script).toContain('-LocalPort 4747,4748')
    expect(script).toContain('-RemoteAddress LocalSubnet')
    expect(script).toContain('-Direction Inbound')
  })
  it('keeps a quote in a folder name inside its quotes', () => {
    expect(ruleScript("C:\\Users\\O'Brien\\app.exe", [4747])).toContain("-Program 'C:\\Users\\O''Brien\\app.exe'")
  })
  it('drops anything that is not a port', () => {
    expect(ruleScript('app.exe', [4747, 0, 70000, 1.5])).toContain('-LocalPort 4747 ')
  })
  it('hands the script over encoded, so nothing in it is read as a command', () => {
    const args = elevatedArgs(ruleScript("C:\\a'; Remove-Item x; '\\app.exe", [4747]))
    const command = args[args.length - 1]
    expect(command).toContain('-Verb RunAs')
    const encoded = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(command)?.[1]
    expect(encoded).toBeTruthy()
    expect(Buffer.from(encoded!, 'base64').toString('utf16le')).toContain("C:\\a''; Remove-Item x; ''\\app.exe")
    expect(command).not.toContain('Remove-Item')
  })
  it('has nothing to do away from Windows', async () => {
    expect(await firewallState('darwin')).toBe('none')
    expect(await openFirewall('app', [4747], 'linux')).toBe('none')
  })
})
