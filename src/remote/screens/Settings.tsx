import { useEffect, useState } from 'react'
import type { ScoringChoice } from '@shared/scoring'
import { AccountLevel } from '../components/AccountLevel'
import { errorText } from '../lib/api'
import { useRemote } from '../remote'

const MODES: ScoringChoice[] = ['off', 'easy', 'hard']
/** The most microphones the computer will score with at once. */
const MOST_MICS = 4

/** Settings: this phone's language, and two choices kept on the computer for the whole room. */
export function Settings() {
  const { state, t, language, languages, setLanguage, send, toast } = useRemote()
  const scoring = state.scoring || 'easy'

  // A tick shows at once, before the computer has confirmed it; its next word on the matter replaces it.
  const [ticked, setTicked] = useState<string[] | null>(null)
  useEffect(() => setTicked(null), [state.micIds])
  const chosen = ticked ?? state.micIds.filter((id) => state.mics.some((mic) => mic.id === id))
  const choose = (next: string[]): void => {
    setTicked(next)
    send('POST', 'microphone', { deviceIds: next }).catch((error: unknown) => {
      toast(errorText(error))
      setTicked(null)
    })
  }

  return (
    <>
      {/* Language: this phone's own choice. */}
      <div className="level">
        <div className="level-name">{t('setLanguage')}</div>
        <div className="level-row wrap">
          {languages.map(({ code, name }) => (
            <button className="key" aria-pressed={language === code} key={code} onClick={() => setLanguage(code)}>
              {name}
            </button>
          ))}
        </div>
      </div>

      {/* Scoring: one choice for the whole room, kept on the computer. */}
      <div className="level">
        <div className="level-name">{t('setScoring')}</div>
        <div className="level-row">
          {MODES.map((mode) => (
            <button className="key" aria-pressed={scoring === mode} key={mode} onClick={() => void send('POST', 'scoring', { mode }).catch((error: unknown) => toast(errorText(error)))}>
              {t(mode)}
            </button>
          ))}
        </div>
        <p className="note">{t(`${scoring}Hint`)}</p>
      </div>

      {/* The computer's microphones: tick the ones that should score. */}
      <div className="level">
        <div className="level-name">{t('setMics')}</div>
        {!state.mics.length ? (
          <p className="note">{t('setMicsNone')}</p>
        ) : (
          <>
            {state.mics.map((mic) => {
              const checked = chosen.includes(mic.id)
              return (
                <label className="choice" key={mic.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && chosen.length >= MOST_MICS}
                    onChange={(event) => choose(event.target.checked ? [...chosen, mic.id] : chosen.filter((id) => id !== mic.id))}
                  />
                  <span>{mic.label}</span>
                </label>
              )
            })}
            <p className="note">{chosen.length ? t('setMicsHint') : t('setMicsDefault')}</p>
          </>
        )}
      </div>

      {/* Signing in: this phone's own, and only through the internet link. */}
      <AccountLevel />
    </>
  )
}
