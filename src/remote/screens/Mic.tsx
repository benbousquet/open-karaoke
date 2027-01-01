import { useEffect, useState, type CSSProperties } from 'react'
import { midiName } from '@shared/pitch'
import type { PhoneMicReading } from '@shared/types'
import { httpsAddress } from '../lib/api'
import { PhoneMic } from '../lib/phoneMic'
import { useRemote } from '../remote'

const BARS = Array.from({ length: 10 }, (_, index) => index)
const LINK: CSSProperties = { display: 'grid', placeItems: 'center', textDecoration: 'none' }

/**
 * This phone as the microphone: a switch, a level meter and the note being
 * sung. Phones only lend their microphone to a secure page, so on the plain
 * one this screen points to the secure copy of the remote instead.
 */
export function Mic() {
  const { state, t, mic, toast } = useRemote()
  const [on, setOn] = useState(mic.on)
  const [reading, setReading] = useState<PhoneMicReading | null>(null)
  /** True while the microphone is being switched on or off: a second tap then waits its turn. */
  const [busy, setBusy] = useState(false)
  useEffect(() => mic.hear(setReading), [mic])

  if (!PhoneMic.allowed) {
    // The address comes from the computer, so it is checked before it becomes a link.
    const secure = httpsAddress(state.secureUrl)
    return (
      <div className="level">
        <p className="note">{secure ? t('micSecure') : t('micNone')}</p>
        {secure && (
          // "#mic" brings the secure page up on this screen.
          <a className="go" href={`${secure}#mic`} style={LINK}>
            {t('micOpenSecure')}
          </a>
        )}
      </div>
    )
  }

  const toggle = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      if (mic.on) await mic.stop()
      else if (!(await mic.start())) toast(t('micDenied'))
    } finally {
      setBusy(false)
      setOn(mic.on)
      if (!mic.on) setReading(null)
    }
  }
  const lit = on && reading ? Math.round(reading.level * 10) : 0

  return (
    <>
      <div className="level">
        <button className="go" disabled={busy} onClick={() => void toggle()}>
          {on ? t('micStop') : t('micStart')}
        </button>
        <div className="level-row">
          <div className="meter" id="mic-meter">
            {BARS.map((bar) => (
              <i className={bar < lit ? 'on' : undefined} key={bar} />
            ))}
          </div>
          <div className="level-name" id="mic-note">
            {on && reading?.midi != null ? midiName(reading.midi) : '–'}
          </div>
        </div>
      </div>
      <p className="note">{on ? t('micOn') : t('micOff')}</p>
    </>
  )
}
