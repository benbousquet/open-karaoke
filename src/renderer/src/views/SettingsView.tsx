import { Mascot } from '../Mascot'
import type { UpdateCheck } from '@shared/types'
import { useState, type ReactNode } from 'react'
import { AUTO_DELAY_KEY } from '@shared/autoDelay'
import type { EfficiencyChoice } from '@shared/efficiency'
import { LANGUAGES, getLanguage, setLanguage, t } from '@shared/i18n'
import { SCORING_CHOICES, type ScoringChoice } from '@shared/scoring'
import { loadMicDelay } from '../audio/calibrate'
import { playTestSound } from '../audio/output'
import { coversOn, setCoversOn } from '../audio/recorder'
import { DEFAULT_PHONE_MIC_DELAY_MS, PHONE_MIC_DELAY_KEY } from '../audio/phoneMic'
import { FeatherIcon, FolderIcon, GlobeIcon, MicIcon, SpeakerIcon, TapeIcon, TargetIcon } from '../icons'
import { MicPicker } from './MicPicker'
import { OutputPicker } from './OutputPicker'

/** A setting's name with its sign beside it, and a line saying what it does. */
function Head({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="setting-text">
      <h2>
        <span className="setting-sign" aria-hidden="true">
          {icon}
        </span>
        {title}
      </h2>
      <p>{children}</p>
    </div>
  )
}

/** The app's settings: language, scoring, speakers and microphones. */
export function SettingsView({ scoring, efficiency, onMicSetup, onSetup }: { scoring: ScoringChoice; efficiency: EfficiencyChoice; onMicSetup(): void; onSetup(): void }) {
  const language = getLanguage()
  // Whether the mic delay follows the singing by itself. Kept on this computer.
  const [autoDelay, setAutoDelay] = useState(() => localStorage.getItem(AUTO_DELAY_KEY) !== '0')
  const chooseAutoDelay = (on: boolean) => {
    setAutoDelay(on)
    localStorage.setItem(AUTO_DELAY_KEY, on ? '1' : '0')
  }
  // Whether the singer's voice is recorded while they sing. The recordings never leave this computer.
  const [covers, setCovers] = useState(coversOn)
  const chooseCovers = (on: boolean) => {
    setCovers(on)
    setCoversOn(on)
  }
  // The delays in use now: read when the page opens, which is after any song that moved them.
  const phoneDelay = Number(localStorage.getItem(PHONE_MIC_DELAY_KEY) ?? DEFAULT_PHONE_MIC_DELAY_MS) || DEFAULT_PHONE_MIC_DELAY_MS
  return (
    <div className="library settings">
      <header className="library-head">
        <div className="library-title">
          <Mascot pose="gear" size={64} />
          <h1>{t('nav.settings')}</h1>
        </div>
      </header>

      <section className="setting stacked">
        <Head icon={<GlobeIcon />} title={t('nav.language')}>
          {t('settings.languageHint')}
        </Head>
        <div className="language many" role="group" aria-label={t('nav.language')}>
          {LANGUAGES.map((option) => (
            <button key={option.code} aria-pressed={language === option.code} onClick={() => setLanguage(option.code)}>
              {option.name}
            </button>
          ))}
        </div>
      </section>

      <section className="setting">
        <Head icon={<TargetIcon />} title={t('settings.scoring')}>
          {t(`settings.scoring.${scoring}Hint`)}
        </Head>
        <div className="language" role="group" aria-label={t('settings.scoring')}>
          {SCORING_CHOICES.map((mode) => (
            <button key={mode} aria-pressed={scoring === mode} onClick={() => void window.utabako.setScoring?.(mode)}>
              {t(`settings.scoring.${mode}`)}
            </button>
          ))}
        </div>
      </section>

      {/* Efficiency mode: off unless someone chooses it here (or accepts the app's one offer after a song that stuttered). */}
      <section className="setting stacked">
        <div className="setting-row">
          <Head icon={<FeatherIcon />} title={t('settings.efficiency')}>
            {t('settings.efficiencyHint')}
          </Head>
          <div className="language" role="group" aria-label={t('settings.efficiency')}>
            {[true, false].map((on) => (
              <button key={String(on)} aria-pressed={efficiency.on === on} onClick={() => void window.utabako.setEfficiency?.(on)}>
                {t(on ? 'settings.on' : 'settings.off')}
              </button>
            ))}
          </div>
        </div>
        {efficiency.on && (
          <div className="setting-row split">
            <div className="setting-text">
              <h2>{t('settings.efficiencyVideo')}</h2>
              <p>{t('settings.efficiencyVideoHint')}</p>
            </div>
            <div className="language" role="group" aria-label={t('settings.efficiencyVideo')}>
              {[true, false].map((on) => (
                <button key={String(on)} aria-pressed={(efficiency.keepVideo === true) === on} onClick={() => void window.utabako.setEfficiency?.(true, on)}>
                  {t(on ? 'settings.on' : 'settings.off')}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="setting stacked">
        <div className="setting-row">
          <Head icon={<SpeakerIcon />} title={t('settings.output')}>
            {t('settings.outputHint')}
          </Head>
          <button className="secondary" onClick={() => void playTestSound()}>
            {t('settings.outputTest')}
          </button>
        </div>
        <OutputPicker />
      </section>

      <section className="setting stacked">
        <div className="setting-row">
          <Head icon={<MicIcon />} title={t('settings.mic')}>
            {t('settings.micHint')}
          </Head>
          <button className="secondary" onClick={onMicSetup}>
            {t('settings.micCheck')}
          </button>
        </div>
        <MicPicker />
        <div className="setting-row split">
          <div className="setting-text">
            <h2>{t('settings.autoDelay')}</h2>
            <p>{t('settings.autoDelayHint')}</p>
            <p className="setting-reading">{t('settings.delaysNow', { mic: loadMicDelay(), phone: phoneDelay })}</p>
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

      <section className="setting stacked">
        <div className="setting-row">
          <Head icon={<TapeIcon />} title={t('settings.covers')}>
            {t('settings.coversHint')}
          </Head>
          <div className="language" role="group" aria-label={t('settings.covers')}>
            {[true, false].map((on) => (
              <button key={String(on)} aria-pressed={covers === on} onClick={() => chooseCovers(on)}>
                {t(on ? 'settings.on' : 'settings.off')}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <button className="secondary cover-folder" onClick={() => void window.utabako.revealCover?.()}>
            <FolderIcon />
            {t('library.reveal')}
          </button>
        </div>
      </section>

      <VersionLine />

      <p className="settings-foot">
        <button className="ghost" onClick={onSetup}>
          {t('settings.runSetup')}
        </button>
      </p>
    </div>
  )
}


/** Which version this is, and a button that looks for a newer one. */
function VersionLine() {
  const [found, setFound] = useState<UpdateCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const check = async () => {
    setChecking(true)
    // (`?.` because a window left open across an update may have an older bridge without this.)
    const result = await window.utabako.checkForUpdates?.().catch(() => null)
    setFound(result ?? null)
    setChecking(false)
  }
  const said: Record<UpdateCheck['state'], string> = {
    latest: t('settings.update.latest'),
    available: t('settings.update.available', { version: found?.version ?? '' }),
    failed: t('settings.update.failed'),
    unpackaged: t('settings.update.unpackaged'),
  }
  return (
    <p className="settings-version">
      {found && <b>{t('settings.update.version', { version: found.current })}</b>}
      <button className="secondary" disabled={checking} onClick={() => void check()}>
        {t(checking ? 'settings.update.checking' : 'settings.update.check')}
      </button>
      <span role="status">{found && !checking ? said[found.state] : ''}</span>
    </p>
  )
}
