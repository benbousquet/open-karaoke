import { t } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { AppState, QueueItem, RemoteInfo } from '@shared/types'
import { CloseIcon, DownIcon, MicIcon, UpIcon } from '../icons'

interface Props {
  state: AppState
  singer: string
  onSinger(name: string): void
  readyCount: number
  onStart(): void
  onMicSetup(): void
}

const HUES = [342, 44, 168, 262, 204, 18]

/** A stable colour per singer, so each person is easy to spot down the queue. */
export function singerHue(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return HUES[hash % HUES.length]
}

export function SingerBadge({ name }: { name: string }) {
  return (
    <span className="badge" style={{ ['--hue' as string]: singerHue(name) }} aria-hidden="true">
      {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

function QueueRow({ item, index, last }: { item: QueueItem; index: number; last: boolean }) {
  const pct = Math.round((item.progress?.pct ?? 0) * 100)
  return (
    <li className={`queue-item ${item.status}`}>
      <SingerBadge name={item.singer} />
      <div className="queue-text">
        <div className="queue-title">{item.title}</div>
        <div className="queue-meta">
          {item.status === 'ready' && item.singer}
          {item.key !== 0 && <span className="queue-key-tag">{`${t('queue.key')} ${item.key > 0 ? '+' : ''}${item.key}`}</span>}
          {item.status === 'processing' && t('queue.itemPreparing', { singer: item.singer, pct })}
          {item.status === 'failed' && <span className="failed-text">{t('queue.itemFailed')}</span>}
        </div>
        {item.status === 'processing' && (
          <div className="bar thin">
            <div className="bar-fill" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
        )}
      </div>
      <div className="queue-actions">
        <button className="icon quiet" aria-label={t('queue.keyDown')} title={t('queue.keyDown')} disabled={item.key <= -6} onClick={() => void window.utabako.setQueueKey(item.id, item.key - 1)}>
          ♭
        </button>
        <button className="icon quiet" aria-label={t('queue.keyUp')} title={t('queue.keyUp')} disabled={item.key >= 6} onClick={() => void window.utabako.setQueueKey(item.id, item.key + 1)}>
          ♯
        </button>
        <button className="icon quiet" aria-label={t('queue.up')} disabled={index === 0} onClick={() => void window.utabako.moveInQueue(item.id, -1)}>
          <UpIcon />
        </button>
        <button className="icon quiet" aria-label={t('queue.down')} disabled={last} onClick={() => void window.utabako.moveInQueue(item.id, 1)}>
          <DownIcon />
        </button>
        <button className="icon quiet" aria-label={t('queue.remove')} onClick={() => void window.utabako.removeFromQueue(item.id)}>
          <CloseIcon />
        </button>
      </div>
    </li>
  )
}

/** The right-hand panel: who is up next, and the QR code for guests' phones. */
export function QueuePanel({ state, singer, onSinger, readyCount, onStart, onMicSetup }: Props) {
  const [remote, setRemote] = useState<RemoteInfo | null>(null)

  useEffect(() => {
    void window.utabako.getRemote().then(setRemote)
  }, [])

  const waiting = state.queue.length > 0 && readyCount === 0

  return (
    <aside className="panel">
      <div className="panel-top">
        <label className="singer-field">
          <span>{t('queue.singingAs')}</span>
          <input value={singer} placeholder={t('queue.name')} maxLength={24} onChange={(event) => onSinger(event.target.value)} />
        </label>
        <button className="icon tool" aria-label={t('mic.title')} title={t('mic.title')} onClick={onMicSetup}>
          <MicIcon />
        </button>
      </div>

      <h2 className="panel-title">
        {t('queue.upNext')}
        {state.queue.length > 0 && <span className="count">{state.queue.length}</span>}
      </h2>

      {state.queue.length === 0 ? (
        <p className="panel-empty">{t('queue.empty')}</p>
      ) : (
        <ul className="queue">
          {state.queue.map((item, index) => (
            <QueueRow key={item.id} item={item} index={index} last={index === state.queue.length - 1} />
          ))}
        </ul>
      )}

      <button className="primary big" disabled={readyCount === 0} onClick={onStart}>
        {waiting ? t('queue.gettingReady') : t('queue.start')}
      </button>

      <div className="qr-card">
        {remote ? <img src={remote.qrDataUrl} alt="QR code that opens the phone remote" /> : <div className="qr-placeholder" />}
        <div>
          <strong>{t('qr.title')}</strong>
          <p>{t('qr.text')}</p>
        </div>
      </div>
    </aside>
  )
}
