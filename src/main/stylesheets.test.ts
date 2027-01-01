import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// A rule left without its closing brace is not an error to a browser: every
// rule after it is read as sitting inside it, and so never applies. In the
// built app the window's stylesheets are joined into one file, so one missing
// brace switches off everything that follows, in the other files too. Nothing
// warns of it, so this does.
const root = path.resolve(__dirname, '../..')
const folders = ['src/renderer/src', 'src/remote']

function stylesheets(folder: string): string[] {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((each) => {
    const file = `${folder}/${each.name}`
    if (each.isDirectory()) return stylesheets(file)
    return each.name.endsWith('.css') ? [file] : []
  })
}

/**
 * What is wrong with the braces in a stylesheet, or null if each one that
 * opens is closed. Braces inside comments and quoted text do not count.
 */
export function braceFault(css: string): string | null {
  /** The line each block still open began on. */
  const open: number[] = []
  let line = 1
  for (let at = 0; at < css.length; at++) {
    const char = css[at]
    if (char === '\n') line++
    else if (char === '/' && css[at + 1] === '*') {
      const end = css.indexOf('*/', at + 2)
      if (end === -1) return `the comment that starts on line ${line} never ends`
      line += css.slice(at, end).split('\n').length - 1
      at = end + 1
    } else if (char === '"' || char === "'") {
      for (at++; at < css.length && css[at] !== char && css[at] !== '\n'; at++) if (css[at] === '\\') at++
      if (css[at] === '\n') line++
    } else if (char === '{') open.push(line)
    else if (char === '}' && open.pop() === undefined) return `line ${line} closes a block that was never opened`
  }
  return open.length ? `the block that opens on line ${open[0]} is never closed` : null
}

describe('stylesheets', () => {
  const files = folders.flatMap(stylesheets)

  it('finds the stylesheets of the window and of the phone remote', () => {
    expect(files).toContain('src/renderer/src/styles.css')
    expect(files).toContain('src/remote/styles.css')
  })

  it.each(files)('%s closes every block it opens', (file) => {
    expect(braceFault(readFileSync(path.join(root, file), 'utf8'))).toBeNull()
  })

  it('tells a missing brace from a balanced sheet', () => {
    expect(braceFault('a { color: red; }\n@media (x) { b { c: d; } }')).toBeNull()
    expect(braceFault('a { color: red; }\nb {\n  color: blue;\nc { d: e; }\n')).toBe('the block that opens on line 2 is never closed')
    expect(braceFault('a { color: red; } }')).toBe('line 1 closes a block that was never opened')
  })

  it('does not count braces in comments or quoted text', () => {
    expect(braceFault('/* } it\'s { */ a::before { content: "{"; }')).toBeNull()
    expect(braceFault("a::after { content: '}'; } /* { */")).toBeNull()
  })
})
