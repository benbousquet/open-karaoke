import { t } from '@shared/i18n'
import { featured, pages, stepRound, topScores } from '@shared/showcase'
import type { AppState, LibrarySong } from '@shared/types'
import { useEffect, useMemo, useState } from 'react'
import { useEffects } from '../efficiency'
import { CloseIcon, PhoneIcon, StarIcon } from '../icons'
import mascot from '../assets/brand/mascot.webp'
import { SingerBadge } from './QueuePanel'

/** How long each song, and each page of scores, stays up. */
const SONG_SECONDS = 8
const SCORES_SECONDS = 6
/** How many top scores show at once. */
const SCORES_AT_ONCE = 4

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`

interface Props {
  state: AppState
  singer: string
  attempt<T>(action: () => Promise<T>): Promise<T | undefined>
  onSing(songId: string): void
  onNotice(text: string): void
  /** Go to the Songs page. */
  onSongs(): void
}

/**
 * The first screen: the sky with little in front of it, your songs going by
 * one at a time, and the top scores turning over underneath.
 *
 * The song on show stops changing while the pointer or the keyboard is on it,
 * so a button never moves out from under a press.
 */
export function HomeView({ state, singer, attempt, onSing, onNotice, onSongs }: Props) {
  const songs = useMemo(() => featured(state.library), [state.library])
  const boards = useMemo(() => {
    const all = topScores(state.library)
    const cut = pages(all, SCORES_AT_ONCE)
    // A last page with one lonely row reads as broken: it shows the last few instead.
    if (cut.length > 1) cut[cut.length - 1] = all.slice(-SCORES_AT_ONCE)
    return cut
  }, [state.library])
  const [at, setAt] = useState(0)
  const [board, setBoard] = useState(0)
  const [held, setHeld] = useState(false)
  const song: LibrarySong | undefined = songs[Math.min(at, songs.length - 1)]
  // In efficiency mode the song on show stays put: the arrow keys and the dots still change it.
  const cycles = useEffects().homeCycles

  useEffect(() => {
    if (!cycles || held || songs.length < 2) return
    const timer = setInterval(() => setAt((now) => stepRound(now, 1, songs.length)), SONG_SECONDS * 1000)
    return () => clearInterval(timer)
  }, [cycles, held, songs.length])
  // The scores keep turning even then (one small change every few seconds, with no other way to reach the later pages).
  useEffect(() => {
    if (boards.length < 2) return
    const timer = setInterval(() => setBoard((now) => stepRound(now, 1, boards.length)), SCORES_SECONDS * 1000)
    return () => clearInterval(timer)
  }, [boards.length])

  const queue = async (chosen: LibrarySong) => {
    await attempt(() => window.utabako.queueSong(chosen.id, singer))
    onNotice(t('library.queued', { title: chosen.title }))
  }

  if (!song) {
    return (
      <div className="home empty-home">
        <img className="home-mascot" src={mascot} alt="" draggable={false} />
        <h1>{t('home.welcome')}</h1>
        <p>{t('home.empty')}</p>
        <button className="primary big" onClick={onSongs}>
          {t('home.find')}
        </button>
      </div>
    )
  }

  const shown = boards[Math.min(board, boards.length - 1)] ?? []
  return (
    <div className="home">
      <section
        className="home-song"
        aria-roledescription="carousel"
        aria-label={t('home.songs')}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') setAt((now) => stepRound(now, 1, songs.length))
          if (event.key === 'ArrowLeft') setAt((now) => stepRound(now, -1, songs.length))
        }}
      >
        {/* Keyed by the song, so each one arrives afresh. */}
        <div className="home-slide" key={song.id} aria-live="off">
          <div className="home-cover">{song.coverUrl ? <img src={song.coverUrl} alt="" /> : <span>♪</span>}</div>
          <div className="home-text">
            <p className="home-label">{t('home.songs')}</p>
            <h1>{song.title}</h1>
            <p className="home-artist">
              {song.artist}
              <span>{clock(song.duration)}</span>
            </p>
            {song.best ? (
              <p className="home-star">
                <StarIcon />
                {t('home.star', { singer: song.best.singer, score: song.best.score.toFixed(3) })}
              </p>
            ) : (
              <p className="home-star none">{t('home.noStar')}</p>
            )}
            <div className="home-actions">
              <button className="primary big" onClick={() => onSing(song.id)}>
                {t('library.sing')}
              </button>
              <button className="secondary big" onClick={() => void queue(song)}>
                {t('library.queue')}
              </button>
            </div>
          </div>
        </div>
        {songs.length > 1 && (
          <div className="home-dots">
            {songs.map((each, index) => (
              <button key={each.id} aria-label={each.title} aria-current={index === at ? 'true' : undefined} onClick={() => setAt(index)} />
            ))}
          </div>
        )}
      </section>

      <section className="home-scores" aria-label={t('home.top')}>
        <h2>
          {t('home.top')}
          {boards.length > 1 && (
            <span>
              {board + 1} / {boards.length}
            </span>
          )}
        </h2>
        {shown.length === 0 ? (
          <p className="home-none">{t('home.noScores')}</p>
        ) : (
          <ol key={board}>
            {shown.map((top) => (
              <li key={top.song.id}>
                <b data-place={top.place}>{top.place}</b>
                <SingerBadge name={top.entry.singer} />
                <div>
                  <strong>{top.entry.singer}</strong>
                  <span>{top.song.title}</span>
                </div>
                <em>{top.entry.score.toFixed(3)}</em>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="home-phones" aria-label={t('home.phones')}>
        <h2>
          <PhoneIcon />
          {t('home.phones')}
          <span>{state.phones.length}</span>
        </h2>
        {state.phones.length === 0 ? (
          <p className="home-none">{t('home.noPhones')}</p>
        ) : (
          <ul>
            {state.phones.map((phone) => (
              <li key={phone.id}>
                <SingerBadge name={phone.name || '?'} />
                {phone.name || t('home.phone')}
                {/* With the waiting room on there are two things to do with a phone: put it back outside
                    (it may ask again), or block it for the rest of the party. Without it, removing is blocking. */}
                <button
                  className="icon quiet"
                  aria-label={t('home.boot', { name: phone.name || t('home.phone') })}
                  title={t('home.boot', { name: phone.name || t('home.phone') })}
                  onClick={() => {
                    const mayAsk = state.door?.ask === true
                    void window.utabako.bootPhone(phone.id, !mayAsk)
                    onNotice(t(mayAsk ? 'home.removedMayAsk' : 'home.booted', { name: phone.name || t('home.phone') }))
                  }}
                >
                  <CloseIcon />
                </button>
                {state.door?.ask === true && (
                  <button
                    className="ghost home-block"
                    onClick={() => {
                      void window.utabako.bootPhone(phone.id, true)
                      onNotice(t('home.booted', { name: phone.name || t('home.phone') }))
                    }}
                  >
                    {t('home.block', { name: phone.name || t('home.phone') })}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
