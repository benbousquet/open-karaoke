/**
 * Signing in on a phone.
 *
 * Only possible when the remote's page came from the relay: a provider sends
 * the browser back to an https address, and the computer on the home network
 * has none. The session is a cookie that only the relay's address reads;
 * this page never sees it, and nothing here is ever sent to the party's computer.
 */
import { CODE } from '@shared/relayProtocol'
import { isProvider, PROVIDERS, type AccountInfo, type Provider } from '@shared/account'

/** The party's code, if this page came from the relay; null if it came from the computer itself. */
export const partyOf = (token: string): string | null => (CODE.test(token) ? token : null)

/** Where a tap on "Sign in with…" goes. The relay sends the phone back to this party afterwards. */
export const signInPath = (provider: Provider, party: string): string => `/auth/${provider}/start?party=${party}`

export interface PhoneAccount {
  /** The sign-ins on offer. Empty when accounts are not switched on. */
  providers: Provider[]
  /** Who is signed in on this phone, or null. */
  account: AccountInfo | null
}

const isAccount = (value: unknown): value is AccountInfo => {
  const account = value as AccountInfo | null
  return !!account && typeof account.id === 'string' && isProvider(account.provider) && typeof account.nickname === 'string'
}

/** Which sign-ins there are, and who (if anyone) is signed in. Never throws: offline is "nothing on offer". */
export async function loadAccount(request: typeof fetch = fetch): Promise<PhoneAccount> {
  try {
    const offered = (await (await request('/auth/providers')).json()) as { providers?: unknown }
    const providers = Array.isArray(offered.providers) ? PROVIDERS.filter((provider) => (offered.providers as unknown[]).includes(provider)) : []
    if (!providers.length) return { providers, account: null }
    const me = await request('/account')
    const { account } = me.ok ? ((await me.json()) as { account?: unknown }) : { account: null }
    return { providers, account: isAccount(account) ? account : null }
  } catch {
    return { providers: [], account: null }
  }
}

/** Change the nickname. @returns the account as it now is, or null if it was not taken */
export async function rename(nickname: string, request: typeof fetch = fetch): Promise<AccountInfo | null> {
  try {
    const response = await request('/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nickname }) })
    const { account } = (await response.json()) as { account?: unknown }
    return response.ok && isAccount(account) ? account : null
  } catch {
    return null
  }
}

/** Sign out on this phone, or delete the account altogether. @returns whether it was done */
export async function leave(how: 'signOut' | 'delete', request: typeof fetch = fetch): Promise<boolean> {
  try {
    return (await (how === 'delete' ? request('/account', { method: 'DELETE' }) : request('/auth/signout', { method: 'POST' }))).ok
  } catch {
    return false
  }
}
