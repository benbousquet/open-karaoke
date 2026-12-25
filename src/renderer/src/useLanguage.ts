import { useSyncExternalStore } from 'react'
import { getLanguage, subscribe, type Language } from '@shared/i18n'

/** The current language. A component that calls this re-renders when it changes. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, getLanguage)
}
