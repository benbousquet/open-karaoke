import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { listOutputs, loadOutputDevice, OUTPUT_CHANGED, saveOutputDevice, type OutputDevice } from '../audio/output'

/**
 * Where the music plays: the system's own choice, or one device picked here.
 * One at a time, so these are radio buttons where the microphones are ticks.
 */
export function OutputPicker() {
  const [outputs, setOutputs] = useState<OutputDevice[]>([])
  const [chosen, setChosen] = useState(loadOutputDevice)

  useEffect(() => {
    const refresh = () => {
      setChosen(loadOutputDevice())
      void listOutputs().then(setOutputs)
    }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    window.addEventListener(OUTPUT_CHANGED, refresh)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      window.removeEventListener(OUTPUT_CHANGED, refresh)
    }
  }, [])

  // A device chosen earlier that is not plugged in now: the system's is in use until it comes back.
  const current = outputs.some((output) => output.id === chosen) ? chosen : ''
  return (
    <div className="mic-picker" role="radiogroup" aria-label={t('settings.output')}>
      <div className="mic-list">
        <label>
          <input type="radio" name="output" checked={current === ''} onChange={() => saveOutputDevice('')} />
          <span>{t('settings.outputDefault')}</span>
        </label>
        {outputs.map((output) => (
          <label key={output.id}>
            <input type="radio" name="output" checked={current === output.id} onChange={() => saveOutputDevice(output.id)} />
            <span>{output.label}</span>
          </label>
        ))}
      </div>
    </div>
  )
}
