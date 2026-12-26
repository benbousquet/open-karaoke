import { en } from './en'
import { es } from './es'
import { fr } from './fr'
import { ja } from './ja'
import { tl } from './tl'
import { yue } from './yue'
import { zhHans } from './zh-Hans'
import { zhHant } from './zh-Hant'
import type { Locale } from './types'

export type { Locale } from './types'
export type { ProgressKey, RemoteKey, TextKey } from './en'
export { en }

/**
 * Every language the app speaks, in the order their buttons are shown.
 * English comes first and is what anything untranslated falls back to.
 *
 * To add a language: copy `en.ts` to a new file here, translate the values
 * (not the keys), and add it to this list. Nothing else needs to change; the
 * desktop app, the phone remote and the tests all read this list.
 */
export const LOCALES: Locale[] = [en, ja, es, fr, tl, zhHans, zhHant, yue]

/**
 * The language to start in for a device whose own languages are `wanted`
 * (most preferred first, as `navigator.languages` gives them). English if
 * none of them is spoken here.
 */
export function matchLocale(wanted: readonly string[], locales: Locale[] = LOCALES): string {
  for (const tag of wanted) {
    const asked = tag.toLowerCase()
    let best: Locale | null = null
    let length = 0
    for (const locale of locales) {
      for (const start of locale.matches) {
        const prefix = start.toLowerCase()
        if ((asked === prefix || asked.startsWith(prefix + '-')) && prefix.length > length) {
          best = locale
          length = prefix.length
        }
      }
    }
    if (best) return best.code
  }
  return locales[0].code
}
