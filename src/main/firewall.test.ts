import { describe, expect, it } from 'vitest'
import { elevatedArgs, firewallState, openFirewall, RULE, ruleScript } from './firewall'

/** The values a script decodes when it runs, in the order they appear. */
const decoded = (script: string) => [...script.matchAll(/FromBase64String\('([A-Za-z0-9+/=]*)'\)/g)].map((match) => Buffer.from(match[1], 'base64').toString('utf16le'))

describe('the Windows firewall rule', () => {
  it('allows only this program, the given ports, and the local network', () => {
    const program = 'C:\\Program Files\\Open Karaoke\\Open Karaoke.exe'
    const script = ruleScript(program, [4747, 4748])
    expect(decoded(script)).toEqual([RULE, program])
    expect(script).toContain('-Program $program')
    expect(script).toContain('-DisplayName $name')
    expect(script).toContain('-LocalPort 4747,4748')
    expect(script).toContain('-RemoteAddress LocalSubnet')
    expect(script).toContain('-Direction Inbound')
  })
  it('never writes the program path into the script, whatever quotes it holds', () => {
    // PowerShell ends a quoted string at curly quotes too, so each of these could break out of quoting.
    for (const quote of ["'", '\u2018', '\u2019', '\u201a', '\u201b', '"', '`', '$(']) {
      const program = `C:\\Users\\a${quote}; Remove-Item x; ${quote}\\app.exe`
      const script = ruleScript(program, [4747])
      expect(script).not.toContain('Remove-Item x')
      expect(script).not.toContain('Users')
      expect(decoded(script)[1]).toBe(program)
    }
  })
  it('drops anything that is not a port', () => {
    expect(ruleScript('app.exe', [4747, 0, 70000, 1.5])).toContain('-LocalPort 4747 ')
  })
  it('hands the script over encoded, so nothing in it is read as a command', () => {
    const script = ruleScript('C:\\app.exe', [4747])
    const args = elevatedArgs(script)
    const command = args[args.length - 1]
    expect(command).toContain('-Verb RunAs')
    const encoded = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(command)?.[1]
    expect(Buffer.from(encoded!, 'base64').toString('utf16le')).toBe(script)
    expect(command).not.toContain('New-NetFirewallRule')
  })
  it('has nothing to do away from Windows', async () => {
    expect(await firewallState('darwin')).toBe('none')
    expect(await openFirewall('app', [4747], 'linux')).toBe('none')
  })
})
