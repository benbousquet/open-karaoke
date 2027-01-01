/**
 * Putting the built script and stylesheet into the page itself, so the phone
 * remote is one file. Used by vite.remote.config.ts as the page is built.
 */

const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The page with the tag that asked for `fileName` replaced by the file's own
 * contents. Returns the page unchanged if it does not ask for that file.
 */
export function inlineIntoPage(html: string, fileName: string, kind: 'script' | 'style', source: string): string {
  const name = escapeForRegExp(fileName)
  if (kind === 'script') {
    // "</script" inside the code would end the tag early; "<\/script" is the same JavaScript.
    const code = source.replace(/<\/(script)/gi, '<\\/$1')
    // A function as the replacement: the code is full of "$", which a string replacement would read as commands.
    return html.replace(new RegExp(`<script\\b[^>]*\\bsrc="[./]*${name}"[^>]*></script>`), () => `<script type="module">${code}</script>`)
  }
  const css = source.replace(/<\/(style)/gi, '<\\/$1')
  return html.replace(new RegExp(`<link\\b[^>]*\\bhref="[./]*${name}"[^>]*>`), () => `<style>${css}</style>`)
}
