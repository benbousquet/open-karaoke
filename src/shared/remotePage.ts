/**
 * Puts the phone remote's page together: the page as written, with every
 * language's words and the language to open in written into it.
 *
 * Used by the app's own server (src/main/server.ts) and by the relay
 * (cloud/src/index.ts), which serves its own copy of the page so that nothing a
 * party's computer sends can run as script on the relay's address.
 */
import { LOCALES, matchLocale } from './locales'

/** JSON that is safe to write inside a <script>: a "<" in any word cannot end the script early. */
export const inScript = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')

/**
 * @param html   the page, with its three placeholders
 * @param accept the phone's Accept-Language header: the page opens in the first of those languages spoken here
 */
export function assembleRemote(html: string, accept: string): string {
  const wanted = accept
    .split(',')
    .map((part) => part.split(';')[0].trim())
    .filter(Boolean)
  return html
    .replace(/\/\*__WORDS__\*\/.*$/m, () => inScript(Object.fromEntries(LOCALES.map((locale) => [locale.code, locale.remote]))))
    .replace(/\/\*__LANGUAGES__\*\/.*$/m, () => inScript(LOCALES.map(({ code, name, tag }) => ({ code, name, tag }))))
    .replace(/\/\*__DEFAULT__\*\/'en'/, () => inScript(matchLocale(wanted)))
}
