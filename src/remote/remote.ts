/** What every screen of the remote can reach: the state, the words, and the things a tap can do. */
import { createContext, useContext } from 'react'
import type { RemoteCommand } from '@shared/types'
import type { PhoneAccount } from './lib/account'
import type { PhoneState, Send } from './lib/api'
import type { DirectLink } from './lib/directLink'
import type { PhoneMic } from './lib/phoneMic'
import type { Pick } from './lib/storage'
import type { LanguageOption, Translate } from './lib/words'

/** The screens, in the order of their tiles on the home screen. */
export const SCREENS = [
  // Every song in one place: the ones ready to sing first, then new ones.
  { id: 'songs', hue: 342 },
  { id: 'queue', hue: 168 },
  { id: 'picks', hue: 18 },
  { id: 'sound', hue: 262 },
  { id: 'scores', hue: 300 },
  { id: 'mic', hue: 44 },
  { id: 'settings', hue: 228 },
] as const
export type ScreenId = (typeof SCREENS)[number]['id']

/** A song to add: one from the library, or a YouTube video; with the key once it has been chosen. */
export type AddRequest = ({ songId: string; videoId?: undefined } | { videoId: string; title: string; songId?: undefined }) & { key?: number }

/** Tells an add button to show its tick (true) or its plus (false). */
export type Mark = (done: boolean) => void

export interface KeyQuestion {
  /** The song the key is for. */
  title: string
  /** The key to start from. */
  key: number
  /** The words on the button that settles it. */
  confirm: string
  done(key: number): void
}

export interface Remote {
  t: Translate
  language: string
  languages: LanguageOption[]
  setLanguage(code: string): void
  /** The latest the computer has said. */
  state: PhoneState
  /** When it said it, by this phone's own clock (`performance.now()`). */
  heardAt: number
  send: Send
  /** The party's code when this page came from the relay; null on the home network, where nobody can sign in. */
  party: string | null
  /** Sign-in on this phone: what is on offer and who is signed in. Null until the relay has answered. */
  account: PhoneAccount | null
  setAccount(account: PhoneAccount): void
  /** Queue entries this phone added: it may change their key and remove them. */
  mine: ReadonlySet<string>
  picks: Pick[]
  mic: PhoneMic
  /** Experimental: microphone readings straight to the computer. Null where it would gain nothing (the page came from the computer itself). */
  direct: DirectLink | null
  toast(message: string): void
  /** Press one of the remote-control buttons. */
  control(command: RemoteCommand): void
  /** Add a song to the queue, asking for a name and a key on the way if need be. */
  add(request: AddRequest, title: string, mark: Mark): void
  askKey(question: KeyQuestion): void
  /** Move a queue entry to a place in the line. */
  moveTo(id: string, to: number): void
}

export const RemoteContext = createContext<Remote | null>(null)

export function useRemote(): Remote {
  const remote = useContext(RemoteContext)
  if (!remote) throw new Error('useRemote is used outside the remote')
  return remote
}
