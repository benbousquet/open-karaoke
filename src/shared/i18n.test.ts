import { afterEach, describe, expect, it } from 'vitest'
import { getLanguage, progressText, setLanguage, setSystem, subscribe, systemOf, t } from './i18n'

afterEach(() => {
  setLanguage('en')
  setSystem('linux')
})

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

  it('uses each system’s own names for things', () => {
    expect(t('library.reveal')).toBe('Show in folder')
    setSystem(systemOf('darwin'))
    expect(t('library.reveal')).toBe('Show in Finder')
    setSystem(systemOf('win32'))
    expect(t('library.reveal')).toBe('Show in File Explorer')
    expect(t('library.trash')).toBe('Move to Recycle Bin')
    setLanguage('ja')
    expect(t('library.reveal')).toBe('エクスプローラーで表示')
    // Text that is the same everywhere has no key per system.
    expect(t('queue.start')).toBe('歌いはじめる')
  })
})
