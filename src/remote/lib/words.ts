/**
 * The remote's text in each language.
 *
 * The page keeps no words of its own: the computer writes every language's
 * words into it as it serves it, from the same files the desktop app uses
 * (src/shared/locales/). Only the types are shared with this code, so the
 * page does not also carry the desktop's text.
 */
import type { RemoteKey } from '@shared/locales'

export type { RemoteKey }
export type Words = Record<string, Partial<Record<RemoteKey, string>>>
export interface LanguageOption {
  code: string
  name: string
  tag: string
}
/** `t('added', { title })`: the text for a key, with the values in braces filled in. */
export type Translate = (key: RemoteKey, values?: Record<string, string | number>) => string

/**
 * A `t` for one language. A key the language has not translated is shown in
 * English; one English does not have either is shown as the key itself.
 */
export function translator(words: Words, language: string): Translate {
  return (key, values = {}) => (words[language]?.[key] ?? words.en?.[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name] ?? ''))
}

/** The language to open in: this phone's own choice if it is still on offer, otherwise the computer's guess. */
export function startingLanguage(words: Words, saved: string | null | undefined, guess: string): string {
  return saved && words[saved] ? saved : guess
}

/** The tag browsers know a language by, used to pick fonts for Chinese and Japanese. */
export function languageTag(languages: LanguageOption[], code: string): string {
  return languages.find((option) => option.code === code)?.tag ?? code
}
