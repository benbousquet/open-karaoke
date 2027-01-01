import { describe, expect, it } from 'vitest'
import { LOCALES } from '@shared/locales'
import { languageTag, startingLanguage, translator, type Words } from './words'

const words: Words = {
  en: { added: 'Added “{title}”', queue: 'Queue', sungTimes: 'Sung {n} times' },
  ja: { queue: '順番' },
}

describe('the remote’s words', () => {
  it('shows a key in the chosen language', () => {
    expect(translator(words, 'ja')('queue')).toBe('順番')
  })

  it('falls back to English, then to the key itself', () => {
    expect(translator(words, 'ja')('sungTimes', { n: 3 })).toBe('Sung 3 times')
    expect(translator(words, 'ja')('picks')).toBe('picks')
    expect(translator({}, 'en')('picks')).toBe('picks')
  })

  it('fills in the values in braces, and leaves a missing one empty', () => {
    const t = translator(words, 'en')
    expect(t('added', { title: 'Lemon' })).toBe('Added “Lemon”')
    expect(t('added')).toBe('Added “”')
  })

  it('does not treat a title as a pattern', () => {
    expect(translator(words, 'en')('added', { title: '$& {title}' })).toBe('Added “$& {title}”')
  })

  it('has every word the screens build from a name, in English', () => {
    // t(`${screen}Hint`), t(mode), t(`${mode}Hint`) and the like are checked by the
    // compiler against English; this makes sure none is an empty string.
    const en = LOCALES[0].remote
    for (const key of ['songs', 'queue', 'picks', 'sound', 'scores', 'mic', 'settings'] as const) {
      expect(en[key]).toBeTruthy()
      expect(en[`${key}Hint`]).toBeTruthy()
    }
    for (const key of ['off', 'easy', 'hard'] as const) expect(en[`${key}Hint`]).toBeTruthy()
  })
})

describe('the language the remote opens in', () => {
  it('is the phone’s own choice when that language is still on offer', () => {
    expect(startingLanguage(words, 'ja', 'en')).toBe('ja')
  })

  it('is the computer’s guess otherwise', () => {
    expect(startingLanguage(words, 'xx', 'ja')).toBe('ja')
    expect(startingLanguage(words, null, 'en')).toBe('en')
  })

  it('is told to the browser by its tag', () => {
    const languages = LOCALES.map(({ code, name, tag }) => ({ code, name, tag }))
    for (const { code, tag } of languages) expect(languageTag(languages, code)).toBe(tag)
    expect(languageTag(languages, 'xx')).toBe('xx')
  })
})
