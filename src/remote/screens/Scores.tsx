import { useEffect, useState } from 'react'
import type { LibrarySong } from '@shared/types'
import { AddButton, EmptyState, Row, StarScore } from '../components/Rows'
import { coverPath, type Answers } from '../lib/api'
import { rankedByLatestWin } from '../lib/songs'
import { useRemote } from '../remote'

/** Song Stars: every song someone holds a score on, the most recently won first. */
export function Scores() {
  const { state, t, send, add } = useRemote()
  const [songs, setSongs] = useState<LibrarySong[] | null>(null)

  // Asked again whenever someone has just scored (the count of scored runs changes).
  useEffect(() => {
    let stale = false
    send<Answers['library']>('GET', 'library?q=')
      .then(({ songs }) => {
        if (!stale) setSongs(rankedByLatestWin(songs))
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [state.scoreCount])

  if (!songs) return null
  if (!songs.length) return <EmptyState heading={t('noScores')} detail={t('noScoresHint')} />
  return songs.map((song) => (
    <Row
      key={song.id}
      image={song.hasCover ? coverPath(song.id) : null}
      title={song.title}
      meta={
        <div className="meta">
          {song.best && <StarScore best={song.best} />}
          <span className="length">{song.plays === 1 ? t('sungOnce') : t('sungTimes', { n: song.plays })}</span>
        </div>
      }
      trailing={<AddButton label={t('sing', { title: song.title })} onAdd={(mark) => add({ songId: song.id }, song.title, mark)} />}
    />
  ))
}
