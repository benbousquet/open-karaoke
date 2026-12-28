import { describe, expect, it } from 'vitest'
import { en, LOCALES, matchLocale } from './index'

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(' ')

describe('every language', () => {
  it('has a code and a name of its own', () => {
    expect(new Set(LOCALES.map((locale) => locale.code)).size).toBe(LOCALES.length)
    expect(new Set(LOCALES.map((locale) => locale.name)).size).toBe(LOCALES.length)
    expect(LOCALES[0]).toBe(en)
  })

  for (const locale of LOCALES) {
    for (const table of ['text', 'remote', 'progress'] as const) {
      const source = en[table] as Record<string, string>
      const translated = locale[table] as Record<string, string>

      it(`${locale.name}: ${table} has no keys English does not have`, () => {
        expect(Object.keys(translated).filter((key) => !(key in source))).toEqual([])
      })

      // A language may be partial while it is being written, but the ones that ship are complete.
      it(`${locale.name}: ${table} is complete`, () => {
        expect(Object.keys(source).filter((key) => !translated[key])).toEqual([])
      })

      it(`${locale.name}: ${table} keeps every {value} that English fills in`, () => {
        const wrong = Object.keys(translated).filter((key) => key in source && placeholders(translated[key]) !== placeholders(source[key]))
        expect(wrong).toEqual([])
      })
    }
  }
})

describe('text for one system', () => {
  it('sits beside a plain key that every other system uses', () => {
    const own = Object.keys(en.text).filter((key) => key.includes('@'))
    expect(own.length).toBeGreaterThan(0)
    expect(own.filter((key) => !/@(mac|windows|linux)$/.test(key))).toEqual([])
    expect(own.filter((key) => !(key.slice(0, key.indexOf('@')) in en.text))).toEqual([])
  })

  it('names nothing from a Mac outside the Mac wording', () => {
    for (const locale of LOCALES) {
      const text = locale.text as Record<string, string>
      const stray = Object.keys(text).filter((key) => !key.endsWith('@mac') && /\bMac\b|Finder|访达/.test(text[key]))
      expect(stray, locale.name).toEqual([])
    }
  })
})

describe('matchLocale', () => {
  it('finds a language from the start of its tag', () => {
    expect(matchLocale(['ja-JP'])).toBe('ja')
    expect(matchLocale(['en-GB', 'ja'])).toBe('en')
  })
  it('tells the three kinds of Chinese apart', () => {
    expect(matchLocale(['zh-CN'])).toBe('zh-Hans')
    expect(matchLocale(['zh-SG'])).toBe('zh-Hans')
    expect(matchLocale(['zh-TW'])).toBe('zh-Hant')
    expect(matchLocale(['zh-Hant-TW'])).toBe('zh-Hant')
    expect(matchLocale(['zh-HK'])).toBe('yue')
  })
  it('falls back to English', () => {
    expect(matchLocale(['xx-YY'])).toBe('en')
    expect(matchLocale([])).toBe('en')
  })
  it('prefers the longer match when two languages answer', () => {
    const wide = { ...en, code: 'zh-Hans', name: 'A', matches: ['zh'] }
    const narrow = { ...en, code: 'yue', name: 'B', matches: ['yue', 'zh-HK'] }
    expect(matchLocale(['zh-HK'], [en, wide, narrow])).toBe('yue')
    expect(matchLocale(['zh-CN'], [en, wide, narrow])).toBe('zh-Hans')
  })
})
