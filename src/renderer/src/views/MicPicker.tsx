import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import type { MicDevice } from '@shared/types'
import { listMics, loadMicDevices, MAX_MICS, MIC_CHANGED, toggleMic } from '../audio/micDevice'

/**
 * A checklist of this Mac's microphones. Tick more than one and they all
 * count toward the same score. With none ticked, the system's microphone is used.
 */
export function MicPicker() {
  const [mics, setMics] = useState<MicDevice[]>([])
  const [chosen, setChosen] = useState(loadMicDevices)

  useEffect(() => {
    const refresh = () => {
      setChosen(loadMicDevices())
      void listMics().then(setMics)
    }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    window.addEventListener(MIC_CHANGED, refresh)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      window.removeEventListener(MIC_CHANGED, refresh)
    }
  }, [])

  const ticked = chosen.filter((id) => mics.some((mic) => mic.id === id))
  return (
    <div className="mic-picker" role="group" aria-label={t('settings.mic')}>
      <div className="mic-list">
      {mics.map((mic) => (
        <label key={mic.id}>
          <input type="checkbox" checked={ticked.includes(mic.id)} disabled={!ticked.includes(mic.id) && ticked.length >= MAX_MICS} onChange={() => toggleMic(mic.id)} />
          <span>{mic.label}</span>
        </label>
      ))}
      </div>
      {mics.length === 0 && <p className="hint">{t('settings.micNone')}</p>}
      {mics.length > 0 && ticked.length !== 1 && <p className="hint">{ticked.length === 0 ? t('settings.micDefault') : t('settings.micTogether')}</p>}
    </div>
  )
}
