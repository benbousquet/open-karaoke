import { Mascot } from '../Mascot'
import { progressText, t, type TextKey } from '@shared/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Recommendation } from '@shared/recommend'
import { tidyTitle } from '@shared/titles'
import { formatDuration, type AppState, type Job, type LibrarySong, type SearchResult } from '@shared/types'
import { parseYouTubeUrl, watchUrl } from '@shared/youtube'
import type { Attempt } from '../App'
import { PublicBoard } from './PublicScores'
import { CompassIcon, FolderIcon, GlobeIcon, ImportIcon, PencilIcon, SearchIcon, StarIcon, TrashIcon } from '../icons'
import { ScoreBoard } from './ScoreBoard'

interface Props {
  state: AppState
  /** The library has not arrived from the main process yet: say nothing about it being empty. */
  loading?: boolean
  singer: string
  attempt: Attempt
  onSing(songId: string): void
  /** Open a song in the editor. */
  onEdit(songId: string): void
  onNotice(message: string): void
  /** Open the YouTube browser. */
  onBrowse(): void
}

const LYRIC_KINDS: Record<string, TextKey> = {
  'lookup-timed+aligned': 'lyrics.wordTimed',
  'lookup-timed': 'lyrics.lineTimed',
  'lookup-plain+aligned': 'lyrics.wordTimed',
  transcribed: 'lyrics.transcribed',
  none: 'lyrics.none',
}

/** Typing pauses this long before YouTube is asked. */
const SEARCH_PAUSE_MS = 450

const thumbnail = (videoId: string) => `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`

function JobRow({ job }: { job: Job }) {
  const pct = Math.round((job.progress?.pct ?? 0) * 100)
  return (
    <li className={`job ${job.status}`}>
      {job.status === 'failed' ? (
        <div className="cover blank">
          <Mascot pose="error" size={54} />
        </div>
      ) : job.thumbnail ? (
        <img className="cover" src={job.thumbnail} alt="" />
      ) : (
        <div className="cover blank">♪</div>
      )}
      <div className="song-text">
        <div className="song-title">{job.title}</div>
        {job.status === 'failed' ? (
          <div className="job-error">{job.error ?? t('job.failed')}</div>
        ) : (
          <>
            <div className="bar">
              <div className="bar-fill" style={{ transform: `scaleX(${pct / 100})` }} />
            </div>
            <div className="song-meta">{job.status === 'waiting' ? t('job.waiting') : `${progressText(job.progress?.message) ?? t('job.starting')} ${pct}%`}</div>
          </>
        )}
      </div>
      {job.status === 'failed' && (
        <button className="ghost" onClick={() => void window.utabako.dismissJob(job.songId)}>
          {t('job.dismiss')}
        </button>
      )}
    </li>
  )
}

interface Found {
  status: 'idle' | 'looking' | 'done' | 'failed'
  results: SearchResult[]
}

/**
 * Every song in one place. The ones ready to sing come first; below them,
 * songs being prepared, then new ones: matches from YouTube while searching,
 * recommendations otherwise.
 */
/** Whether a video is about as long as a song is. Unknown lengths (live streams) are not. */
const songLength = (result: SearchResult) => result.duration != null && result.duration >= 60 && result.duration <= 600

export function LibraryView({ state, loading, singer, attempt, onSing, onEdit, onNotice, onBrowse }: Props) {
  const [filter, setFilter] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  /** The song whose public board is open. */
  const [publicFor, setPublicFor] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [boardFor, setBoardFor] = useState<string | null>(null)
  const boardSong = state.library.find((song) => song.id === boardFor)
  const query = filter.trim()

  const songs = useMemo(() => {
    const wanted = query.toLowerCase()
    return wanted ? state.library.filter((song) => `${song.title} ${song.artist}`.toLowerCase().includes(wanted)) : state.library
  }, [state.library, query])

  // ---- new songs matching the search
  const [found, setFound] = useState<Found>({ status: 'idle', results: [] })
  const asked = useRef(0)
  useEffect(() => {
    const ticket = ++asked.current
    if (query.length < 2) return setFound({ status: 'idle', results: [] })
    setFound((before) => ({ status: 'looking', results: before.results }))
    const timer = setTimeout(async () => {
      try {
        // A pasted link is looked up directly; anything else is a search.
        const linked = parseYouTubeUrl(query)
        const results = linked
          ? await window.utabako.videoInfo(watchUrl(linked)).then((info) => [{ videoId: info.videoId, url: watchUrl(info.videoId), title: info.title, channel: info.artist, duration: info.duration, thumbnail: info.thumbnail }])
          : await window.utabako.search(query)
        if (asked.current === ticket) setFound({ status: 'done', results })
      } catch {
        if (asked.current === ticket) setFound({ status: 'failed', results: [] })
      }
    }, SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [query])

  // ---- recommendations: asked for again when the library or what was sung last changes
  const [rows, setRows] = useState<Recommendation[] | null>(null)
  const sungLast = state.nowPlaying?.songId ?? ''
  useEffect(() => {
    let current = true
    void window.utabako
      .recommendations?.()
      .then((answer) => current && setRows(answer))
      .catch(() => current && setRows([]))
    return () => {
      current = false
    }
  }, [state.library.length, sungLast])

  // Songs already here, or on their way, are never offered as new.
  const known = useMemo(() => new Set([...state.library.map((song) => song.id), ...state.jobs.map((job) => job.songId)]), [state.library, state.jobs])
  // Songs first: a video much shorter or longer than a song (a clip, a live stream, an hour of
  // something else) is kept, but at the end of the list and dimmed.
  const fresh = found.results.filter((result) => !known.has(result.videoId)).sort((a, b) => Number(songLength(b)) - Number(songLength(a)))
  const recommended = (rows ?? []).map((row) => ({ ...row, results: row.results.filter((result) => !known.has(result.videoId)) })).filter((row) => row.results.length > 0)

  // The file chooser belongs to the system, so the button waits while it is open.
  const importFile = async () => {
    setImporting(true)
    const result = await attempt(() => window.utabako.importFile())
    setImporting(false)
    if (result?.status === 'started') onNotice(t('import.started', { title: result.title }))
    if (result?.status === 'exists') onNotice(t('import.exists', { title: result.title }))
  }

  const queue = async (song: LibrarySong) => {
    await attempt(() => window.utabako.queueSong(song.id, singer))
    onNotice(t('library.queued', { title: song.title }))
  }

  /** Start getting a new song ready, with or without a place in the queue. */
  const get = async (result: SearchResult, queued: boolean) => {
    const added = await attempt(async () => {
      await window.utabako.addVideo({ url: watchUrl(result.videoId), singer, thumbnail: thumbnail(result.videoId), libraryOnly: !queued, title: result.title, artist: '', namesEdited: false })
      return true
    })
    if (added) onNotice(t(queued ? 'find.addedQueue' : 'find.addedLibrary', { title: tidyTitle(result.title, result.channel) }))
  }

  const newActions = (result: SearchResult) => (
    <>
      <button className="secondary" title={t('songs.saveTip')} onClick={() => void get(result, false)}>
        {t('songs.save')}
      </button>
      <button className="primary" onClick={() => void get(result, true)}>
        {t('library.queue')}
      </button>
    </>
  )

  const nothingAtAll = !loading && state.library.length === 0 && state.jobs.length === 0 && !query

  return (
    <div className="library songs-page">
      <header className="library-head">
        <div className="library-title">
          <h1>{t('nav.songs')}</h1>
          {state.library.length > 0 && <span>{state.library.length === 1 ? t('library.count.one') : t('library.count.many', { n: state.library.length })}</span>}
        </div>
        <label className="search wide">
          <SearchIcon />
          <input type="search" placeholder={t('songs.search')} aria-label={t('songs.search')} value={filter} onChange={(event) => setFilter(event.target.value)} />
        </label>
        <button className="secondary" onClick={onBrowse}>
          <CompassIcon />
          {t('songs.browse')}
        </button>
        <button className="secondary import" disabled={importing} aria-label={t('library.import')} title={t('library.importTip')} onClick={() => void importFile()}>
          <ImportIcon />
          <span>{t('library.import')}</span>
        </button>
      </header>

      {nothingAtAll && (
        <div className="empty">
          <Mascot pose="search" size={150} />
          <p>{t('library.empty')}</p>
          <p className="hint">{t('library.emptyHint')}</p>
        </div>
      )}

      {loading && (
        <section aria-hidden="true">
          <ul className="songs skeleton">
            {[0, 1, 2].map((index) => (
              <li key={index} className="song">
                <div className="cover" />
                <div className="song-text">
                  <i style={{ width: `${40 - index * 8}%` }} />
                  <i style={{ width: '20%' }} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {songs.length > 0 && (
        <section>
          <h2 className="section-title">{t('songs.ready')}</h2>
          <ul className="songs">
            {songs.map((song) => (
              <li key={song.id} className="song">
                {song.coverUrl ? <img className="cover" src={song.coverUrl} alt="" /> : <div className="cover blank">♪</div>}
                <div className="song-text">
                  <div className="song-title">{song.title}</div>
                  <div className="song-meta">
                    <span className="tag ready">{t('songs.readyTag')}</span>
                    {song.artist && <span className="by">{song.artist}</span>}
                    <span className="length">{formatDuration(song.duration)}</span>
                    <span className="lyric-kind">{t(LYRIC_KINDS[song.lyricsSource] ?? 'lyrics.some')}</span>
                  </div>
                </div>
                {song.best && (
                  <button className="star-chip" title={t('score.show', { title: song.title })} onClick={() => setBoardFor(song.id)}>
                    <StarIcon />
                    <b>{song.best.score.toFixed(3)}</b>
                    <span>{song.best.singer}</span>
                  </button>
                )}
                {confirming === song.id ? (
                  <>
                    <button className="ghost" onClick={() => setConfirming(null)}>
                      {t('library.keep')}
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        setConfirming(null)
                        void attempt(() => window.utabako.deleteSong(song.id))
                      }}
                    >
                      {t('library.trash')}
                    </button>
                  </>
                ) : (
                  <>
                    <button className="icon quiet reveal" aria-label={t('editor.open')} title={t('editor.open')} onClick={() => onEdit(song.id)}>
                      <PencilIcon />
                    </button>
                    {/* Anyone's published scores for this song. Asks Open Karaoke's server only when pressed, and not at all with the cloud off. */}
                    {state.cloud !== false && (
                      <button className="icon quiet reveal" aria-label={t('board.open')} title={t('board.open')} onClick={() => setPublicFor(song.id)}>
                        <GlobeIcon />
                      </button>
                    )}
                    <button className="icon quiet reveal" aria-label={t('library.reveal')} title={t('library.reveal')} onClick={() => void window.utabako.revealSong(song.id)}>
                      <FolderIcon />
                    </button>
                    <button className="icon quiet reveal" aria-label={t('library.delete')} title={t('library.delete')} onClick={() => setConfirming(song.id)}>
                      <TrashIcon />
                    </button>
                    <button className="secondary" onClick={() => void queue(song)}>
                      {t('library.queue')}
                    </button>
                    <button className="primary" onClick={() => onSing(song.id)}>
                      {t('library.sing')}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.jobs.length > 0 && (
        <section>
          <h2 className="section-title">{t('library.preparing')}</h2>
          <ul className="songs">
            {state.jobs.map((job) => (
              <JobRow key={job.songId} job={job} />
            ))}
          </ul>
        </section>
      )}

      {query.length >= 2 && (
        <section>
          <h2 className="section-title">
            {t('songs.fromYouTube')}
            {found.status === 'looking' && <span className="spinner" role="status" aria-label={t('songs.searching')} />}
          </h2>
          {fresh.length > 0 ? (
            <ul className={`songs ${found.status === 'looking' ? 'stale' : ''}`}>
              {fresh.map((result) => (
                <li key={result.videoId} className={`song new ${songLength(result) ? '' : 'unlikely'}`}>
                  <img className="cover" src={thumbnail(result.videoId)} alt="" loading="lazy" />
                  <div className="song-text">
                    <div className="song-title" title={result.title}>
                      {tidyTitle(result.title, result.channel)}
                    </div>
                    <div className="song-meta">
                      <span className="tag new" title={t('songs.newHint')}>
                        {t('songs.newTag')}
                      </span>
                      {result.channel && <span className="by">{result.channel}</span>}
                      {result.duration != null && <span className="length">{formatDuration(result.duration)}</span>}
                    </div>
                  </div>
                  {newActions(result)}
                </li>
              ))}
            </ul>
          ) : found.status === 'looking' || found.status === 'idle' ? (
            <ul className="songs skeleton" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <li key={index} className="song">
                  <div className="cover" />
                  <div className="song-text">
                    <i style={{ width: `${46 - index * 9}%` }} />
                    <i style={{ width: '22%' }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="section-note">{found.status === 'failed' ? t('songs.searchFailed') : songs.length > 0 ? t('songs.nothingMore', { query }) : t('songs.nothingNew', { query })}</p>
          )}
        </section>
      )}

      {!query && recommended.length > 0 && (
        <section className="recommended">
          <h2 className="section-title">{t('songs.recommended')}</h2>
          {recommended.map((row) => (
            <div key={row.artist} className="shelf">
              <h3>{t(row.reason === 'sung' ? 'songs.becauseSung' : 'songs.moreBy', { artist: row.artist })}</h3>
              <ul>
                {row.results.map((result) => (
                  <li key={result.videoId} className="card">
                    <div className="card-art">
                      <img src={thumbnail(result.videoId)} alt="" loading="lazy" />
                      {result.duration != null && <span>{formatDuration(result.duration)}</span>}
                    </div>
                    <div className="card-title" title={result.title}>
                      {tidyTitle(result.title, row.artist)}
                    </div>
                    <div className="card-actions">{newActions(result)}</div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {boardSong && (
        <ScoreBoard
          song={boardSong}
          onClose={() => setBoardFor(null)}
          onSing={() => {
            setBoardFor(null)
            onSing(boardSong.id)
          }}
          onPublic={
            state.cloud !== false
              ? () => {
                  setBoardFor(null)
                  setPublicFor(boardSong.id)
                }
              : undefined
          }
        />
      )}
      {publicFor && <PublicBoard songId={publicFor} onClose={() => setPublicFor(null)} />}
    </div>
  )
}
