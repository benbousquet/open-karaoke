import { AUTO_DELAY_KEY } from '@shared/autoDelay'
import { t } from '@shared/i18n'
import { SCORING_CHOICES, type ScoringChoice } from '@shared/scoring'
import { formatDuration } from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { playTestSound } from '../audio/output'
import { CloseIcon } from '../icons'
import { MicPicker } from '../views/MicPicker'
import { MonitorControls, MonitorSwitch } from '../views/MonitorControls'
import { OutputPicker } from '../views/OutputPicker'

interface Props {
  /** The scoring chosen for the room, and the one this run began with. */
  scoring: ScoringChoice
  running: ScoringChoice
  /** The mic delay in use, in milliseconds. The control bar has this slider too, when it has room. */
  micDelay: number
  onMicDelay(ms: number): void
  /** How many seconds of the video's opening are being skipped; 0 when none are. */
  opening: number
  /** Play the recording from its very start after all, opening included. */
  onWhole(): void
  onClose(): void
}

/**
 * The few settings worth reaching for in the middle of a song, without
 * leaving it: how singing is scored, whether the singers hear themselves
 * (and with what effect), where the music plays, which
 * microphones listen, and whether the mic delay looks after itself.
 *
 * Each is the same setting as on the Settings page. Speakers and microphones
 * change at once; scoring changes when the song next starts from the top.
 */
export function QuickSettings({ scoring, running, micDelay, onMicDelay, opening, onWhole, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const [autoDelay, setAutoDelay] = useState(() => localStorage.getItem(AUTO_DELAY_KEY) !== '0')
  const chooseAutoDelay = (on: boolean) => {
    setAutoDelay(on)
    localStorage.setItem(AUTO_DELAY_KEY, on ? '1' : '0')
  }

  useEffect(() => {
    panel.current?.focus()
    // A press anywhere else puts the panel away, as it would a menu.
    const away = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (!panel.current?.contains(target) && !target.closest('[data-quick-settings]')) onClose()
    }
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [onClose])

  return (
    <div className="stage-settings" ref={panel} role="dialog" aria-label={t('stage.settings')} tabIndex={-1}>
      <header>
        <h2>{t('stage.settings')}</h2>
        <button className="icon quiet" aria-label={t('common.done')} title={t('common.done')} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      {opening > 0 && (
        <section>
          <p className="hint first">{t('stage.settings.opening', { time: formatDuration(opening) })}</p>
          <button className="secondary" onClick={onWhole}>
            {t('stage.settings.playWhole')}
          </button>
        </section>
      )}

      <section>
        <h3>{t('settings.scoring')}</h3>
        <div className="language" role="group" aria-label={t('settings.scoring')}>
          {SCORING_CHOICES.map((mode) => (
            <button key={mode} aria-pressed={scoring === mode} onClick={() => void window.utabako.setScoring?.(mode)}>
              {t(`settings.scoring.${mode}`)}
            </button>
          ))}
        </div>
        {scoring !== running && <p className="hint">{t('stage.settings.scoringNext')}</p>}
      </section>

      <section>
        <div className="stage-settings-row">
          <h3>{t('settings.monitor')}</h3>
          <MonitorSwitch />
        </div>
        <MonitorControls />
      </section>

      <section>
        <div className="stage-settings-row">
          <h3>{t('settings.output')}</h3>
          <button className="ghost" onClick={() => void playTestSound()}>
            {t('settings.outputTest')}
          </button>
        </div>
        <OutputPicker />
      </section>

      <section>
        <h3>{t('settings.mic')}</h3>
        <MicPicker />
      </section>

      <section>
        <div className="stage-settings-row">
          <h3>{t('settings.autoDelay')}</h3>
          <div className="language" role="group" aria-label={t('settings.autoDelay')}>
            {[true, false].map((on) => (
              <button key={String(on)} aria-pressed={autoDelay === on} onClick={() => chooseAutoDelay(on)}>
                {t(on ? 'settings.on' : 'settings.off')}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">{t('stage.settings.autoDelayHint')}</p>
        <label className="slider">
          {t('stage.micDelay', { ms: micDelay })}
          <input type="range" min="0" max="500" step="5" value={micDelay} onChange={(event) => onMicDelay(Number(event.target.value))} />
        </label>
      </section>
    </div>
  )
}
