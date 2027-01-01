import { useEffect, useState } from 'react'
import { languageTag, t } from '@shared/i18n'
import type { SongScores } from '@shared/scoreboard'
import type { LibrarySong } from '@shared/types'
import { StarIcon } from '../icons'

const RECENT_SHOWN = 6

function day(at: string): string {
  return new Date(at).toLocaleDateString(languageTag(), { month: 'short', day: 'numeric' })
}

/**
 * A song's board: every singer's best, then the latest runs.
 *
 * @param onPublic opens the song's public board (anyone's scores, from Open Karaoke's server).
 *                 Left out when the cloud is switched off. Nothing is asked of the server until it is pressed.
 */
export function ScoreBoard({ song, onClose, onSing, onPublic }: { song: LibrarySong; onClose(): void; onSing(): void; onPublic?: () => void }) {
  const [scores, setScores] = useState<SongScores | null>(null)
  // Asked for again whenever the song's top score or play count changes.
  useEffect(() => {
    void window.utabako.songScores?.(song.id).then(setScores)
  }, [song.id, song.plays, song.best?.score])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog board" role="dialog" aria-label={t('score.boardFor', { title: song.title })} onClick={(event) => event.stopPropagation()}>
        <h2>{song.title}</h2>
        <p className="dialog-text">{song.plays === 1 ? t('score.plays.one') : t('score.plays.many', { n: song.plays })}</p>

        <section className="dialog-section">
          <h3>{t('score.best')}</h3>
          <ol className="board-list">
            {(scores?.best ?? []).map((entry, index) => (
              <li key={entry.singer} className={index === 0 ? 'top' : undefined}>
                <span className="board-place">{index === 0 ? <StarIcon /> : index + 1}</span>
                <span className="board-singer">
                  {entry.singer}
                  {index === 0 && <i className="star-mark">{t('score.star')}</i>}
                  {entry.mode === 'easy' && <i className="easy-mark">{t('score.easy')}</i>}
                </span>
                <span className="board-when">{day(entry.at)}</span>
                <b>{entry.score.toFixed(3)}</b>
              </li>
            ))}
          </ol>
        </section>

        {scores && scores.recent.length > 1 && (
          <section className="dialog-section">
            <h3>{t('score.recent')}</h3>
            <ol className="board-list plain">
              {scores.recent.slice(0, RECENT_SHOWN).map((entry, index) => (
                <li key={index}>
                  <span className="board-singer">
                  {entry.singer}
                  {entry.mode === 'easy' && <i className="easy-mark">{t('score.easy')}</i>}
                </span>
                  <span className="board-when">{day(entry.at)}</span>
                  <b>{entry.score.toFixed(3)}</b>
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="dialog-actions">
          {onPublic && (
            <button className="ghost" onClick={onPublic}>
              {t('board.open')}
            </button>
          )}
          <button className="ghost" onClick={onClose}>
            {t('common.done')}
          </button>
          <button className="primary" onClick={onSing}>
            {t('score.challenge')}
          </button>
        </div>
      </div>
    </div>
  )
}
