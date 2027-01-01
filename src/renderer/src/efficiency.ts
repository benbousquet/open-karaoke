import { effectsFor, type Effects, type EfficiencyChoice } from '@shared/efficiency'
import { useSyncExternalStore } from 'react'

/**
 * Efficiency mode as this window knows it.
 *
 * The choice is kept by the main process and arrives with the rest of the
 * app's state. It is also remembered here, so that the very first frame after
 * the app opens is already drawn the light way: on the computers this mode is
 * for, the full sky is exactly what should never start.
 *
 * Screens ask `effects()` what to draw. The styles ask the page itself: the
 * root element says `data-efficiency="on"` (see efficiency.css).
 */
const KEY = 'efficiency'

function remembered(): EfficiencyChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as EfficiencyChoice | null
    return { on: saved?.on === true, keepVideo: saved?.keepVideo === true }
  } catch {
    return { on: false, keepVideo: false }
  }
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let choice = remembered()
let current = effectsFor(choice, reducedMotion.matches)
const listeners = new Set<() => void>()

function apply(): void {
  current = effectsFor(choice, reducedMotion.matches)
  if (choice.on) document.documentElement.dataset.efficiency = 'on'
  else delete document.documentElement.dataset.efficiency
  for (const listener of listeners) listener()
}
apply()
reducedMotion.addEventListener('change', apply)

/** Take the choice the main process reports. */
export function setEfficiency(next: EfficiencyChoice | undefined): void {
  const on = next?.on === true
  const keepVideo = next?.keepVideo === true
  if (on === choice.on && keepVideo === (choice.keepVideo === true)) return
  choice = { on, keepVideo }
  localStorage.setItem(KEY, JSON.stringify(choice))
  apply()
}

/** What to draw right now. Read it when a screen opens; the menus' sky follows it live through `useEffects`. */
export const effects = (): Effects => current
export const efficiencyChoice = (): EfficiencyChoice => choice

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
/** The same, for a component that should draw again when the mode changes. */
export const useEffects = (): Effects => useSyncExternalStore(subscribe, effects)

/** Remembered once the app has offered the mode to a computer that was struggling: it offers once, and never again. */
const OFFERED_KEY = 'efficiencyOffered'
export const efficiencyOffered = (): boolean => localStorage.getItem(OFFERED_KEY) != null
export const noteEfficiencyOffered = (): void => localStorage.setItem(OFFERED_KEY, '1')
