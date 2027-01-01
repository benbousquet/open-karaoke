import { useEffect, useState, type CSSProperties } from 'react'
import { midiName } from '@shared/pitch'
import type { PhoneMicReading } from '@shared/types'
import { httpsAddress } from '../lib/api'
import type { DirectState } from '../lib/directLink'
import { PhoneMic } from '../lib/phoneMic'
import { useRemote } from '../remote'

const BARS = Array.from({ length: 10 }, (_, index) => index)
/** Where this phone keeps its choice about the direct link. */
const DIRECT_CHOICE = 'directLink'
const LINK: CSSProperties = { display: 'grid', placeItems: 'center', textDecoration: 'none' }

/**
 * This phone as the microphone: a switch, a level meter and the note being
 * sung. Phones only lend their microphone to a secure page, so on the plain
 * one this screen points to the secure copy of the remote instead.
 */
export function Mic() {
  const { state, t, mic, direct, watching, toast } = useRemote()
  const [on, setOn] = useState(mic.on)
  const [reading, setReading] = useState<PhoneMicReading | null>(null)
  /** True while the microphone is being switched on or off: a second tap then waits its turn. */
  const [busy, setBusy] = useState(false)
  useEffect(() => mic.hear(setReading), [mic])

  // Someone watching from another home hears the music late, and their voice would reach the host
  // later still: scoring it would be unfair, so the microphone is not offered to them at all.
  if (watching) {
    return (
      <div className="level">
        <p className="note">{t('watchNoSinging')}</p>
      </div>
    )
  }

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

  // Experimental, and this phone's own choice: send readings straight to the computer.
  const [wantDirect, setWantDirect] = useState(() => localStorage.getItem(DIRECT_CHOICE) === 'on')
  const [directState, setDirectState] = useState<DirectState>(direct?.state ?? 'off')
  useEffect(() => direct?.watch(setDirectState), [direct])

  const toggle = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      if (mic.on) {
        direct?.close()
        await mic.stop()
      } else if (!(await mic.start())) toast(t('micDenied'))
      else if (wantDirect) void direct?.connect()
    } finally {
      setBusy(false)
      setOn(mic.on)
      if (!mic.on) setReading(null)
    }
  }
  const chooseDirect = (wanted: boolean): void => {
    localStorage.setItem(DIRECT_CHOICE, wanted ? 'on' : 'off')
    setWantDirect(wanted)
    if (!wanted) direct?.close()
    else if (mic.on) void direct?.connect()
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
      {direct && (
        <div className="level">
          <label className="choice">
            <input type="checkbox" checked={wantDirect} onChange={(event) => chooseDirect(event.target.checked)} />
            <span>{t('micDirect')}</span>
          </label>
          {on && wantDirect && directState !== 'off' && <p className="note">{t(directState === 'on' ? 'micDirectOn' : directState === 'trying' ? 'micDirectTrying' : 'micDirectOff')}</p>}
        </div>
      )}
    </>
  )
}
