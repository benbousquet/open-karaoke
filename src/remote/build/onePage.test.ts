import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOCALES, matchLocale } from '@shared/locales'
import { inlineIntoPage } from './onePage'

describe('writing the built files into the page', () => {
  const page = '<head><script type="module" crossorigin src="./assets/index-Ab_1.js"></script><link rel="stylesheet" crossorigin href="./assets/index-Cd.2.css"></head>'

  it('replaces the tag that asked for a script with the script itself', () => {
    const html = inlineIntoPage(page, 'assets/index-Ab_1.js', 'script', 'console.log(1)')
    expect(html).toContain('<script type="module">console.log(1)</script>')
    expect(html).not.toContain('index-Ab_1.js')
  })

  it('replaces the tag that asked for a stylesheet with the styles themselves', () => {
    const html = inlineIntoPage(page, 'assets/index-Cd.2.css', 'style', 'body{margin:0}')
    expect(html).toContain('<style>body{margin:0}</style>')
    expect(html).not.toContain('<link')
  })

  it('copies code exactly, even where it looks like a replacement pattern', () => {
    const code = 'const a="$&",b="$1",c=`$\'`'
    expect(inlineIntoPage(page, 'assets/index-Ab_1.js', 'script', code)).toContain(`<script type="module">${code}</script>`)
  })

  it('does not let the code end its own tag early', () => {
    const html = inlineIntoPage(page, 'assets/index-Ab_1.js', 'script', 'const end="</script>"')
    expect(html).toContain('const end="<\\/script>"')
    expect(html.match(/<\/script>/g)).toHaveLength(1)
  })

  it('leaves the page alone when it does not ask for that file', () => {
    expect(inlineIntoPage(page, 'assets/other.js', 'script', 'x')).toBe(page)
    // A dot in a file's name is a dot, not "any character".
    expect(inlineIntoPage(page, 'assets/index-CdX2.css', 'style', 'x')).toBe(page)
  })
})

describe('the remote’s page before it is built', () => {
  const template = readFileSync(resolve(__dirname, '../index.html'), 'utf8')

  // The same three replacements as `remotePage()` in src/main/server.ts, which
  // is how every language's words get into the page as it is served.
  const inScript = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')
  const served = template
    .replace(/\/\*__WORDS__\*\/.*$/m, () => inScript(Object.fromEntries(LOCALES.map((locale) => [locale.code, locale.remote]))))
    .replace(/\/\*__LANGUAGES__\*\/.*$/m, () => inScript(LOCALES.map(({ code, name, tag }) => ({ code, name, tag }))))
    .replace(/\/\*__DEFAULT__\*\/'en'/, () => inScript(matchLocale(['ja-JP'])))

  it('has a place for the words, the languages and the starting language', () => {
    expect(served).not.toContain('__WORDS__*/')
    expect(served).not.toContain('__LANGUAGES__*/')
    expect(served).not.toContain('__DEFAULT__*/')
  })

  it('is still a working script once they are filled in', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(served)?.[1] ?? ''
    const filled = new Function(`${script}; return { words: __WORDS__, languages: __LANGUAGES__, language: __DEFAULT__ }`)() as { words: Record<string, Record<string, string>>; languages: { code: string }[]; language: string }
    expect(Object.keys(filled.words)).toEqual(LOCALES.map((locale) => locale.code))
    expect(filled.words.en.queue).toBe(LOCALES[0].remote.queue)
    expect(filled.languages.map((language) => language.code)).toEqual(LOCALES.map((locale) => locale.code))
    expect(filled.language).toBe('ja')
  })

  it('asks for nothing but its own script', () => {
    // One file is all the cloud relay carries: no stylesheet, font or picture may be fetched by the page.
    expect(template.match(/\bsrc="[^"]*"/g)).toEqual(['src="./main.tsx"'])
    expect(template).not.toMatch(/<link\b/)
  })
})
