import { useState } from 'react'
import { AUTO_DELAY_KEY } from '@shared/autoDelay'
import { LANGUAGES, getLanguage, setLanguage, t } from '@shared/i18n'
import { SCORING_CHOICES, type ScoringChoice } from '@shared/scoring'
import { MicPicker } from './MicPicker'

/** The app's settings: language and microphone. */
export function SettingsView({ scoring, onMicSetup }: { scoring: ScoringChoice; onMicSetup(): void }) {
  const language = getLanguage()
  // Whether the mic delay follows the singing by itself. Kept on this computer.
  const [autoDelay, setAutoDelay] = useState(() => localStorage.getItem(AUTO_DELAY_KEY) !== '0')
  const chooseAutoDelay = (on: boolean) => {
    setAutoDelay(on)
    localStorage.setItem(AUTO_DELAY_KEY, on ? '1' : '0')
  }
  return (
    <div className="library settings">
      <header className="library-head">
        <div className="library-title">
          <h1>{t('nav.settings')}</h1>
        </div>
      </header>

      <section className="setting stacked">
        <div className="setting-text">
          <h2>{t('nav.language')}</h2>
          <p>{t('settings.languageHint')}</p>
        </div>
        <div className="language many" role="group" aria-label={t('nav.language')}>
          {LANGUAGES.map((option) => (
            <button key={option.code} aria-pressed={language === option.code} onClick={() => setLanguage(option.code)}>
              {option.name}
            </button>
          ))}
        </div>
      </section>

      <section className="setting">
        <div className="setting-text">
          <h2>{t('settings.scoring')}</h2>
          <p>{t(`settings.scoring.${scoring}Hint`)}</p>
        </div>
        <div className="language" role="group" aria-label={t('settings.scoring')}>
          {SCORING_CHOICES.map((mode) => (
            <button key={mode} aria-pressed={scoring === mode} onClick={() => void window.utabako.setScoring?.(mode)}>
              {t(`settings.scoring.${mode}`)}
            </button>
          ))}
        </div>
      </section>

      <section className="setting stacked">
        <div className="setting-row">
          <div className="setting-text">
            <h2>{t('settings.mic')}</h2>
            <p>{t('settings.micHint')}</p>
          </div>
          <button className="secondary" onClick={onMicSetup}>
            {t('settings.micCheck')}
          </button>
        </div>
        <MicPicker />
        <div className="setting-row split">
          <div className="setting-text">
            <h2>{t('settings.autoDelay')}</h2>
            <p>{t('settings.autoDelayHint')}</p>
          </div>
          <div className="language" role="group" aria-label={t('settings.autoDelay')}>
            {[true, false].map((on) => (
              <button key={String(on)} aria-pressed={autoDelay === on} onClick={() => chooseAutoDelay(on)}>
                {t(on ? 'settings.on' : 'settings.off')}
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
