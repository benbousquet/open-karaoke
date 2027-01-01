import { useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { t } from '@shared/i18n'
import { MAX_VIEWERS, spread, type Viewer } from '@shared/watchParty'
import { CloseIcon } from '../icons'
import { watchParty, type PartyState } from '../watchParty'
import { SingerBadge } from './QueuePanel'

const useParty = (): PartyState => useSyncExternalStore(watchParty.subscribe, watchParty.read)

/** In the queue panel, under the code for phones: what a watch party is, and the way in to it. */
export function WatchPartyCard() {
  const party = useParty()
  const on = party.phase === 'on'
  return (
    <div className="watch-card" data-on={on || undefined}>
      <div>
        <strong>
          {on && <i className="watch-dot" aria-hidden="true" />}
          {t('watch.title')}
        </strong>
        <p>{on ? t('watch.watching', { count: party.viewers.length }) : t('watch.card')}</p>
      </div>
      <button className="secondary" onClick={() => watchParty.show(true)}>
        {t(on ? 'watch.manage' : 'watch.open')}
      </button>
    </div>
  )
}

/**
 * Drawn once, over every screen: a mark that stays up for as long as the
 * window is being shared (so the host cannot forget that it is), and the
 * party's dialog.
 */
export function WatchPartyLayer({ cloud }: { cloud: boolean }) {
  const party = useParty()
  return createPortal(
    <>
      {party.phase === 'on' && !party.dialog && (
        <button className="watch-live" onClick={() => watchParty.show(true)} title={t('watch.manage')}>
          <i className="watch-dot" aria-hidden="true" />
          {t('watch.live')} · {t('watch.watching', { count: party.viewers.length })}
        </button>
      )}
      {party.dialog && <WatchPartyDialog party={party} cloud={cloud} />}
    </>,
    document.body,
  )
}

/** What a viewer's row says about them: still connecting, or how far behind the host they are. */
function viewerStatus(viewer: Viewer): string {
  if (viewer.state === 'connecting') return t('watch.connecting')
  if (viewer.state === 'lost') return t('watch.lost')
  const delay = viewer.delayMs == null ? t('watch.measuring') : t(viewer.approximate ? 'watch.delayAbout' : 'watch.delay', { ms: viewer.delayMs })
  // A viewer who is sent no picture, and draws the singing screen from what it is told.
  return viewer.drawn ? `${delay} · ${t('watch.drawn')}` : delay
}

function WatchPartyDialog({ party, cloud }: { party: PartyState; cloud: boolean }) {
  const [copied, setCopied] = useState(false)
  const [removedName, setRemovedName] = useState('')
  const close = (): void => watchParty.show(false)
  const apart = spread(party.viewers)

  const copy = (): void => {
    if (!party.url) return
    void navigator.clipboard.writeText(party.url).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    })
  }

  return (
    <div className="scrim" onClick={close}>
      <div className="dialog watch-party" role="dialog" aria-label={t('watch.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('watch.title')}</h2>

        {party.phase !== 'on' ? (
          <>
            <p className="dialog-text">{t('watch.what')}</p>
            <p className="dialog-text">{t('watch.sends')}</p>
            <p className="dialog-text">{t('watch.direct')}</p>
            <p className="dialog-text watch-rights">{t('watch.rights')}</p>
            <p className="dialog-text">{t('watch.singing')}</p>
            {!cloud && <p className="dialog-text warn">{t('watch.noCloud')}</p>}
            {party.error === 'capture' && <p className="dialog-text warn">{t('watch.failed')}</p>}
            <div className="dialog-actions">
              <button className="secondary" onClick={close}>
                {t('common.cancel')}
              </button>
              <button className="primary" disabled={!cloud || party.phase === 'starting'} onClick={() => void watchParty.start()}>
                {t(party.phase === 'starting' ? 'watch.starting' : 'watch.start')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="dialog-text">{t('watch.link')}</p>
            <div className="watch-link">
              <code className="address">{party.url}</code>
              <button className="secondary" onClick={copy}>
                {t(copied ? 'watch.copied' : 'watch.copy')}
              </button>
            </div>
            {party.relay !== 'on' && <p className="dialog-text warn">{t('watch.relayWaiting')}</p>}

            <h3>
              {t('watch.viewers')} <span className="count">{party.viewers.length}</span>
            </h3>
            {party.viewers.length === 0 ? (
              <p className="dialog-text">{t('watch.nobody')}</p>
            ) : (
              <ul className="watch-viewers">
                {party.viewers.map((viewer) => {
                  const name = viewer.name || t('watch.viewer')
                  return (
                    <li key={viewer.id}>
                      <SingerBadge name={viewer.name || '?'} />
                      <div>
                        <strong>{name}</strong>
                        <span>{viewerStatus(viewer)}</span>
                      </div>
                      <button
                        className="icon quiet"
                        aria-label={t('watch.remove', { name })}
                        title={t('watch.remove', { name })}
                        onClick={() => {
                          watchParty.remove(viewer.id)
                          setRemovedName(name)
                        }}
                      >
                        <CloseIcon />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            {apart != null && <p className="dialog-text">{t('watch.spread', { ms: apart })}</p>}
            {party.viewers.length >= MAX_VIEWERS && <p className="dialog-text">{t('watch.full', { max: MAX_VIEWERS })}</p>}
            {removedName && <p className="dialog-text">{t('watch.removed', { name: removedName })}</p>}

            <label className="watch-voice">
              <input type="checkbox" checked={party.voice} onChange={(event) => void watchParty.setVoice(event.target.checked)} />
              <span>
                {t('watch.voice')}
                <small>{t('watch.voiceHint')}</small>
              </span>
            </label>
            {party.error === 'voice' && <p className="dialog-text warn">{t('watch.voiceFailed')}</p>}
            <p className="dialog-text watch-rights">{t('watch.rights')}</p>

            <div className="dialog-actions">
              <button className="secondary danger" onClick={() => void watchParty.stop()}>
                {t('watch.end')}
              </button>
              <button className="primary" onClick={close}>
                {t('common.done')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
