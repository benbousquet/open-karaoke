import { t } from '@shared/i18n'
import { formatDuration, type LibrarySong } from '@shared/types'
import { useMemo, useState } from 'react'
import { SearchIcon } from '../icons'
import { Mascot } from '../Mascot'

interface Props {
  library: LibrarySong[]
  /** The song being opened, while it loads. */
  opening: string | null
  onOpen(songId: string): void
  /** Go to the Songs page. */
  onSongs(): void
}

/**
 * The Practice page: choose a song to rehearse. Any song in the library can
 * be practised; choosing one opens the practice room over the whole window.
 */
export function PracticeView({ library, opening, onOpen, onSongs }: Props) {
  const [query, setQuery] = useState('')
  const listed = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    const all = [...library].sort((a, b) => a.title.localeCompare(b.title))
    return wanted ? all.filter((song) => `${song.title} ${song.artist}`.toLowerCase().includes(wanted)) : all
  }, [library, query])

  return (
    <div className="library practice-page">
      <header className="library-head">
        <h1>{t('nav.practice')}</h1>
        {library.length > 0 && (
          <label className="search wide">
            <SearchIcon />
            <input type="search" placeholder={t('library.search')} aria-label={t('library.searchLabel')} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        )}
      </header>
      <p className="practice-intro">{t('practice.intro')}</p>

      {library.length === 0 && (
        <div className="practice-none">
          <Mascot pose="search" size={120} />
          <p>{t('practice.empty')}</p>
          <button className="primary" onClick={onSongs}>
            {t('nav.songs')}
          </button>
        </div>
      )}
      {library.length > 0 && listed.length === 0 && <p className="practice-none">{t('history.noMatch')}</p>}

      <ul className="practice-songs">
        {listed.map((song) => (
          <li key={song.id}>
            <button disabled={opening != null} data-opening={opening === song.id ? 'true' : undefined} onClick={() => onOpen(song.id)}>
              <span className="practice-art">{song.coverUrl ? <img src={song.coverUrl} alt="" /> : <span>♪</span>}</span>
              <span className="practice-song">
                <strong>{song.title}</strong>
                <span>{song.artist}</span>
              </span>
              <span className="practice-length">{formatDuration(song.duration)}</span>
              <span className="practice-go">{opening === song.id ? <span className="spinner" /> : t('practice.open')}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
