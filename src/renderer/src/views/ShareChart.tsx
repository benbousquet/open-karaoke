import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import type { CloudResult, ShareInfo } from '@shared/types'

/** Why something did not go through, in words. */
function said(result: CloudResult & { ok: false }): string {
  if (result.why === 'signed out') return t('editor.share.signedOut')
  if (result.why === 'cloud off') return t('editor.share.cloudOff')
  if (result.why === 'too many') return t('editor.share.tooMany')
  if (result.why === 'taken down') return t('editor.share.takenDown')
  return t('editor.share.failed')
}

/**
 * The editor's Share sheet.
 *
 * Before anything is sent it says exactly what would be: how many line
 * timings and notes, under which nickname, and what never leaves the
 * computer. A song that is using a chart somebody else shared gets a
 * different sheet: was that chart good?
 *
 * @param unsaved whether the editor holds changes not yet saved (what is shared is the saved song)
 */
export function ShareChart({ songId, unsaved, onNotice, onClose }: { songId: string; unsaved: boolean; onNotice(text: string): void; onClose(): void }) {
  const [info, setInfo] = useState<ShareInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    let current = true
    void window.utabako.shareInfo(songId).then((loaded) => current && setInfo(loaded), () => current && onClose())
    return () => {
      current = false
    }
  }, [songId, onClose])

  const share = async (): Promise<void> => {
    setBusy(true)
    setProblem('')
    const result = await window.utabako.shareChart(songId).catch((): CloudResult => ({ ok: false, why: 'unreachable' }))
    setBusy(false)
    if (!result.ok) return setProblem(said(result))
    onNotice(t('editor.share.done', { version: result.version ?? 1 }))
    onClose()
  }
  const rate = async (good: boolean): Promise<void> => {
    setBusy(true)
    setProblem('')
    const result = await window.utabako.rateChart(songId, good).catch((): CloudResult => ({ ok: false, why: 'unreachable' }))
    setBusy(false)
    if (!result.ok) return setProblem(said(result))
    onNotice(t('editor.share.thanks'))
    onClose()
  }

  const given = info?.link && !info.link.mine ? info.link : null
  const mine = info?.link?.mine && !unsaved ? info.link : null
  const barred: Record<NonNullable<ShareInfo['bar']>, string> = {
    'not from YouTube': t('editor.share.notYoutube'),
    'not edited': t('editor.share.notEdited'),
    'someone else’s': '',
    'cloud off': t('editor.share.cloudOff'),
    'signed out': t('editor.share.signedOut'),
  }
  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog share-chart" role="dialog" aria-label={t('editor.share.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('editor.share.title')}</h2>
        {info && given && (
          <>
            <p className="dialog-text">{given.author ? t('editor.share.given', { name: given.author, version: given.version }) : t('editor.share.givenAnon', { version: given.version })}</p>
            <div className="dialog-actions">
              <button className="ghost" onClick={onClose}>
                {t('common.cancel')}
              </button>
              <button className="secondary" aria-pressed={given.said === 'bad'} disabled={busy} onClick={() => void rate(false)}>
                {t('editor.share.bad')}
              </button>
              <button className="primary" aria-pressed={given.said === 'good'} disabled={busy} onClick={() => void rate(true)}>
                {t('editor.share.good')}
              </button>
            </div>
          </>
        )}
        {info && !given && (
          <>
            {mine ? (
              // Shared already, and not changed since (a saved change would have cleared this): nothing new to send.
              <p className="dialog-text">{t('editor.share.mine', { version: mine.version })}</p>
            ) : info.bar ? (
              <p className="dialog-text">{barred[info.bar]}</p>
            ) : (
              <>
                <p className="dialog-text">{info.lines > 0 ? t('editor.share.what', { lines: info.lines, notes: info.notes }) : t('editor.share.whatNotes', { notes: info.notes })}</p>
                <p className="dialog-text share-never">{t('editor.share.never')}</p>
                <p className="dialog-text">{t('editor.share.terms', { name: info.nickname })}</p>
                {unsaved && <p className="dialog-text">{t('editor.share.unsaved')}</p>}
              </>
            )}
            <div className="dialog-actions">
              <button className="ghost" onClick={onClose}>
                {t(info.bar || mine ? 'common.done' : 'common.cancel')}
              </button>
              {!info.bar && !mine && (
                <button className="primary" disabled={busy || unsaved} onClick={() => void share()}>
                  {t('editor.share.go')}
                </button>
              )}
            </div>
          </>
        )}
        <p className="dialog-text" role="status">
          {problem}
        </p>
      </div>
    </div>
  )
}
