/**
 * The app's text in each language.
 *
 * `t('queue.start')` returns the text for the current language. Values in
 * braces are filled in: t('sheet.addFor', { name: 'Mika' }).
 *
 * The words themselves live in `locales/`, one file per language; see
 * `locales/index.ts` for how to add one. Anything a language has not
 * translated is shown in English.
 *
 * A few texts name things only one system has, such as the Finder. Those have
 * a key per system beside the plain one: 'library.reveal@mac' is shown on a
 * Mac and 'library.reveal@windows' on Windows, while 'library.reveal' is the
 * wording for everything else. Screens ask for the plain key.
 *
 * The current language lives in this module, not in React. Screens re-render
 * on a change because the top-level App subscribes with `useLanguage`.
 */
import { en, LOCALES, matchLocale, type Locale, type ProgressKey, type TextKey } from './locales'

export type { TextKey } from './locales'
/** A language's code, e.g. 'en' or 'ja'. Any of the codes in `LANGUAGES`. */
export type Language = string
export const LANGUAGES: { code: Language; name: string; tag: string }[] = LOCALES.map(({ code, name, tag }) => ({ code, name, tag }))

const BY_CODE = new Map<string, Locale>(LOCALES.map((locale) => [locale.code, locale]))

const STORAGE_KEY = 'language'
const storage = typeof localStorage === 'undefined' ? null : localStorage

/** The language chosen last time; failing that, the first of the device's own languages that is spoken here. */
function initial(): Locale {
  const saved = storage?.getItem(STORAGE_KEY)
  const wanted = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])
  return BY_CODE.get(saved ?? '') ?? BY_CODE.get(matchLocale(wanted)) ?? en
}

let current: Locale = initial()
if (typeof document !== 'undefined') document.documentElement.lang = current.tag
const listeners = new Set<() => void>()

export function getLanguage(): Language {
  return current.code
}

/** The current language as browsers name it (for example 'ja-JP'), for formatting dates and numbers. */
export function languageTag(): string {
  return current.tag
}

export function setLanguage(language: Language): void {
  current = BY_CODE.get(language) ?? en
  storage?.setItem(STORAGE_KEY, current.code)
  // The page's language also chooses the right letterforms for Chinese and Japanese text.
  if (typeof document !== 'undefined') document.documentElement.lang = current.tag
  listeners.forEach((listener) => listener())
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The systems whose own names for things the text can use. */
export type System = 'mac' | 'windows' | 'linux'

/** The system behind what Node calls `process.platform`. */
export function systemOf(platform: string | undefined): System {
  if (platform === 'darwin') return 'mac'
  return platform === 'win32' ? 'windows' : 'linux'
}

let system: System = 'linux'

/** Say which system the app is running on, so text can use that system's names. */
export function setSystem(next: System): void {
  system = next
}

export function t(key: TextKey, values: Record<string, string | number> = {}): string {
  const own = `${key}@${system}` as TextKey
  const text = current.text[own] ?? current.text[key] ?? en.text[own] ?? en.text[key]
  return text.replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name] ?? ''))
}

/** Progress messages arrive from the song processor in English; this puts them in the current language. */
export function progressText(message: string | null | undefined): string | null {
  if (!message) return null
  return current.progress[message as ProgressKey] ?? message
}
