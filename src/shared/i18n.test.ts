import { afterEach, describe, expect, it } from 'vitest'
import { getLanguage, progressText, setLanguage, subscribe, t } from './i18n'

afterEach(() => setLanguage('en'))

describe('translations', () => {
  it('fills in values and switches language', () => {
    expect(t('sheet.addFor', { name: 'Mika' })).toBe('Add to queue for Mika')
    setLanguage('ja')
    expect(getLanguage()).toBe('ja')
    expect(t('sheet.addFor', { name: 'Mika' })).toBe('Mikaさんで予約する')
    expect(t('queue.start')).toBe('歌いはじめる')
  })

  it('tells subscribers when the language changes', () => {
    let calls = 0
    const stop = subscribe(() => calls++)
    setLanguage('ja')
    stop()
    setLanguage('en')
    expect(calls).toBe(1)
  })

  it('translates known progress messages and passes others through', () => {
    setLanguage('ja')
    expect(progressText('Removing vocals')).toBe('ボーカルを取り除いています')
    expect(progressText('Something new')).toBe('Something new')
    expect(progressText(null)).toBeNull()
  })
})
