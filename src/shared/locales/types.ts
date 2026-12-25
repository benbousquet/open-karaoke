import type { ProgressKey, RemoteKey, TextKey } from './en'

/**
 * One language of the app: the desktop's text, the phone remote's text, and
 * the song processor's progress messages.
 *
 * Every table may leave keys out. Whatever is missing is shown in English, so
 * a new language can start with a handful of lines and grow.
 */
export interface Locale {
  /** What the language is saved and switched by. Short, and never changed once people have chosen it. */
  code: string
  /** The language's name in itself, as shown on its button. */
  name: string
  /** The tag browsers know it by (BCP 47): used for dates, and to pick fonts for Chinese and Japanese. */
  tag: string
  /**
   * The start of the device languages this one answers to, e.g. ['fr'] answers
   * to fr, fr-CA and fr-BE. When two languages both answer, the longer match wins.
   */
  matches: string[]
  text: Partial<Record<TextKey, string>>
  remote: Partial<Record<RemoteKey, string>>
  progress: Partial<Record<ProgressKey, string>>
}
