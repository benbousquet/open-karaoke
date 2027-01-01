import { t } from '@shared/i18n'
import { LATE_MONITOR_MS, MAX_MONITOR_VOLUME, MONITOR_PRESETS, type MonitorSettings } from '@shared/voiceFx'
import { useEffect, useState } from 'react'
import { loadMonitor, MONITOR_CHANGED, saveMonitor, useMonitorStatus } from '../audio/monitor'
import { efficiencyChoice, useEffects } from '../efficiency'

/** The saved choice, kept current wherever it is changed (the Settings page, the quick settings). */
export function useMonitor(): [MonitorSettings, (change: Partial<MonitorSettings>) => void] {
  const [settings, setSettings] = useState(loadMonitor)
  useEffect(() => {
    const refresh = () => setSettings(loadMonitor())
    window.addEventListener(MONITOR_CHANGED, refresh)
    return () => window.removeEventListener(MONITOR_CHANGED, refresh)
  }, [])
  return [settings, (change) => saveMonitor({ ...loadMonitor(), ...change })]
}

/** The on/off switch for hearing yourself. */
export function MonitorSwitch() {
  const [settings, change] = useMonitor()
  return (
    <div className="language" role="group" aria-label={t('settings.monitor')}>
      {[true, false].map((on) => (
        <button key={String(on)} aria-pressed={settings.on === on} onClick={() => change({ on })}>
          {t(on ? 'settings.on' : 'settings.off')}
        </button>
      ))}
    </div>
  )
}

/**
 * Which effect, how much of it, and how loud the voice is; with the warning
 * about howling, and what the song in progress (if any) reports: how late the
 * voice is heard, and whether it had to be turned down.
 */
export function MonitorControls() {
  const [settings, change] = useMonitor()
  const status = useMonitorStatus()
  // Read through the hook so the note appears and goes as the mode is switched.
  useEffects()
  const light = efficiencyChoice().on
  if (!settings.on) return null
  const percent = (value: number) => Math.round(value * 100)
  return (
    <div className="monitor-controls">
      <div className="language many" role="group" aria-label={t('monitor.effect')}>
        {MONITOR_PRESETS.map((preset) => (
          <button key={preset} aria-pressed={settings.preset === preset} onClick={() => change({ preset })}>
            {t(`monitor.preset.${preset}`)}
          </button>
        ))}
      </div>
      <label className="slider">
        <span>{t('monitor.volume', { percent: percent(settings.volume) })}</span>
        <input type="range" min="0" max={MAX_MONITOR_VOLUME} step="0.05" value={settings.volume} onChange={(event) => change({ volume: Number(event.target.value) })} />
      </label>
      <label className="slider" data-idle={settings.preset === 'plain' || undefined}>
        <span>{t('monitor.amount', { percent: percent(settings.amount) })}</span>
        <input type="range" min="0" max="1" step="0.05" value={settings.amount} disabled={settings.preset === 'plain'} onChange={(event) => change({ amount: Number(event.target.value) })} />
      </label>
      {status.held && (
        <p className="monitor-note warn" role="status">
          {t('monitor.party')}
        </p>
      )}
      {status.howls > 0 && (
        <p className="monitor-note warn" role="status">
          {t('monitor.howled')}
        </p>
      )}
      {status.live && status.latencyMs != null && <p className="monitor-note">{t(status.latencyMs > LATE_MONITOR_MS ? 'monitor.latencyLate' : 'monitor.latency', { ms: status.latencyMs })}</p>}
      {light && settings.preset !== 'plain' && settings.preset !== 'echo' && <p className="monitor-note">{t('monitor.light')}</p>}
      <p className="monitor-note">{t('settings.monitorWarn')}</p>
    </div>
  )
}
