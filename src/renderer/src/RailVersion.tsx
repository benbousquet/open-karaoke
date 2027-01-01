import { t } from '@shared/i18n'
import type { UpdateCheck } from '@shared/types'
import { useEffect, useState } from 'react'

/**
 * At the foot of the sidebar, under Settings: which version this is, and a
 * way to look for a newer one. What a download in progress is doing is shown
 * just above, by the sidebar's own update line.
 */
export function RailVersion() {
  const [version, setVersion] = useState('')
  const [found, setFound] = useState<UpdateCheck | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    // (`?.` because a window left open across an update may have an older bridge without this.)
    void window.utabako.getVersion?.().then(setVersion)
  }, [])

  const check = async () => {
    setChecking(true)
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
    <div className="rail-version">
      <span>{version && t('settings.update.version', { version })}</span>
      <button className="link" disabled={checking} onClick={() => void check()}>
        {t(checking ? 'settings.update.checking' : 'settings.update.check')}
      </button>
      <p role="status">{found && !checking ? said[found.state] : ''}</p>
    </div>
  )
}
