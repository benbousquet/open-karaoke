import type { RemoteKey } from '@shared/locales'

declare global {
  /** Every language's words for the remote, written into the page by the computer as it serves it. */
  var __WORDS__: Record<string, Partial<Record<RemoteKey, string>>> | undefined
  /** The languages on offer, in the order their buttons are shown. */
  var __LANGUAGES__: { code: string; name: string; tag: string }[] | undefined
  /** The computer's guess at this phone's language, from the languages the phone asked for. */
  var __DEFAULT__: string | undefined
}

export {}
