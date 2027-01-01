/**
 * Letting phones through the Windows firewall.
 *
 * Windows blocks other devices from reaching a program until someone allows
 * it. Its own prompt is easy to dismiss, and allows only "private" networks,
 * while many home networks are marked "public". So the app can add one narrow
 * rule itself, when asked to: this program, the remote's two ports, and only
 * devices on the same local network. Windows asks for an administrator's
 * go-ahead before it is added.
 */
import { execFile } from 'node:child_process'

export const RULE = 'Open Karaoke remote'

/** `open`: the rule is there. `closed`: it is not. `none`: not Windows, so there is nothing to do. */
export type FirewallState = 'open' | 'closed' | 'none'

const run = (file: string, args: string[]) =>
  new Promise<number>((resolve) => {
    execFile(file, args, { windowsHide: true }, (error) => resolve(error ? (typeof error.code === 'number' ? error.code : 1) : 0))
  })

/**
 * A value for a PowerShell script, as an expression that decodes it when the script runs.
 *
 * The value never appears in the script's text. Quoting it instead would be
 * unsafe: PowerShell ends a quoted string at curly quotes as well as straight
 * ones, so a folder named with one could finish the string early and have the
 * rest of its name run as a command, as an administrator.
 */
const literal = (value: string) => `([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${Buffer.from(value, 'utf16le').toString('base64')}')))`

/** The PowerShell that replaces the rule. Runs as an administrator. */
export function ruleScript(program: string, ports: number[]): string {
  const wanted = ports.filter((port) => Number.isInteger(port) && port > 0 && port < 65536)
  return [
    `$name = ${literal(RULE)}`,
    `$program = ${literal(program)}`,
    'Remove-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue',
    `New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Program $program -Protocol TCP -LocalPort ${wanted.join(',')} -RemoteAddress LocalSubnet -Profile Any | Out-Null`,
  ].join('; ')
}

/**
 * The arguments that run `script` as an administrator.
 * The script travels encoded, so no path or name in it can be misread as part of a command.
 */
export function elevatedArgs(script: string): string[] {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return ['-NoProfile', '-NonInteractive', '-Command', `Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'`]
}

/** Whether the rule is in place. */
export async function firewallState(platform = process.platform): Promise<FirewallState> {
  if (platform !== 'win32') return 'none'
  // `netsh` answers 0 when a rule by that name exists, in any language of Windows.
  return (await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE}`])) === 0 ? 'open' : 'closed'
}

/** Add the rule (Windows asks the user first), and say whether it is there afterwards. */
export async function openFirewall(program: string, ports: number[], platform = process.platform): Promise<FirewallState> {
  if (platform !== 'win32') return 'none'
  await run('powershell', elevatedArgs(ruleScript(program, ports)))
  return firewallState(platform)
}
