/**
 * The waiting room, as a phone meets it. When the host has switched "Ask
 * before letting phones join" on, the computer answers the phone's live
 * connection with where it stands instead of with the party, until it is let in.
 */
import type { Knock, Standing } from '@shared/waitingRoom'

export type { Knock }

const STANDINGS: readonly Standing[] = ['in', 'waiting', 'away', 'slow down', 'blocked']

/** Where this phone stands, from what the computer sent; null if that is not something it says. */
export function standingOf(data: string): Standing | null {
  try {
    const { standing } = JSON.parse(data) as { standing?: unknown }
    return STANDINGS.find((known) => known === standing) ?? null
  } catch {
    return null
  }
}

/**
 * What the phone shows for a standing: nothing once it is in, the waiting
 * screen while it waits, and otherwise why it is outside.
 * `again` is whether it may ask again now.
 */
export function doorScreen(standing: Standing | null): { words: 'doorWaiting' | 'doorAway' | 'doorSlow'; again: boolean } | null {
  if (standing === 'waiting') return { words: 'doorWaiting', again: false }
  if (standing === 'away') return { words: 'doorAway', again: true }
  if (standing === 'slow down') return { words: 'doorSlow', again: false }
  return null
}

/** Whether the phone should keep its connection (and keep reconnecting), or stop and wait to be told to ask again. */
export const keepsListening = (standing: Standing): boolean => standing === 'in' || standing === 'waiting'

/** The people at the door that a guest may answer for, if the host lets guests do that. */
export function atTheDoor(door: unknown): Knock[] {
  if (!Array.isArray(door)) return []
  return door.filter((knock): knock is Knock => !!knock && typeof (knock as Knock).key === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test((knock as Knock).key) && typeof (knock as Knock).name === 'string').slice(0, 30)
}
