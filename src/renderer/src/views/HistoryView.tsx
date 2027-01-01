import { planVoiceOnly } from '@shared/coverMix'
import { languageTag, t } from '@shared/i18n'
import { peakOf } from '@shared/loudness'
import { formatBytes, historyTotals, listHistory, type Performance } from '@shared/performance'
import { formatDuration, type LibrarySong } from '@shared/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { channelsOf, decodeBytes, MixPreview } from '../audio/coverMixer'
import { followOutput } from '../audio/output'
import { CloseIcon, FolderIcon, ImportIcon, PauseIcon, PhoneIcon, PlayIcon, SearchIcon, SparkleIcon, TrashIcon } from '../icons'
import { CoverExport } from './CoverExport'
import { CoverPolish } from './CoverPolish'
import { SingerBadge } from './QueuePanel'

/** How many performances are listed before "show more" is needed. */
const PAGE = 60

interface Props {
  library: LibrarySong[]
  attempt<T>(action: () => Promise<T>): Promise<T | undefined>
  onNotice(text: string): void
}

/** Which cover is playing, if any. `loading` while its sound is being read. */
interface Playing {
  id: string
  state: 'loading' | 'playing' | 'paused'
}

/**
 * Plays covers back, one at a time, by themselves (no music). A quiet
 * recording is turned up so it can be heard; nothing about the file changes.
 */
function useCoverPlayback(onFail: () => void) {
  const context = useRef<AudioContext | null>(null)
  const unfollow = useRef<(() => void) | null>(null)
  const preview = useRef<MixPreview | null>(null)
  const asked = useRef(0)
  const [playing, setPlaying] = useState<Playing | null>(null)

  const stop = useCallback(() => {
    asked.current += 1
    preview.current?.close()
    preview.current = null
    setPlaying(null)
  }, [])

  const toggle = useCallback(
    async (performance: Performance) => {
      const current = preview.current
      if (current && playing?.id === performance.id && playing.state !== 'loading') {
        if (current.playing) current.pause()
        else current.play()
        return setPlaying({ id: performance.id, state: current.playing ? 'playing' : 'paused' })
      }
      stop()
      const mine = asked.current
      setPlaying({ id: performance.id, state: 'loading' })
      try {
        if (!context.current) {
          context.current = new AudioContext()
          unfollow.current = followOutput(context.current)
        }
        const bytes = await window.utabako.coverAudio(performance.id)
        if (!bytes) throw new Error('The recording is missing.')
        const voice = await decodeBytes(context.current, bytes)
        if (asked.current !== mine) return
        const peak = peakOf(channelsOf(voice))
        const made = new MixPreview(context.current, { voice, music: null }, { plan: planVoiceOnly({ seconds: voice.duration }), voice: peak > 0 ? Math.min(10, 0.9 / peak) : 1, music: 0, master: 1 })
        made.onEnded = () => asked.current === mine && stop()
        preview.current = made
        made.play()
        setPlaying({ id: performance.id, state: 'playing' })
      } catch (reason) {
        console.error('Could not play the cover:', reason)
        if (asked.current === mine) {
          stop()
          onFail()
        }
      }
    },
    [playing, stop, onFail],
  )

  useEffect(
    () => () => {
      preview.current?.close()
      unfollow.current?.()
      void context.current?.close()
    },
    [],
  )
  return { playing, toggle, stop, preview }
}

/** The line along the bottom of the row that is playing: how far it has got, and a place to click to move. */
function PlayLine({ preview }: { preview: React.RefObject<MixPreview | null> }) {
  const fill = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const current = preview.current
      if (!current || !fill.current) return
      fill.current.style.transform = `scaleX(${current.length > 0 ? current.position / current.length : 0})`
      if (clock.current) clock.current.textContent = `${formatDuration(current.position)} / ${formatDuration(current.length)}`
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [preview])
  return (
    <div
      className="history-line"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        const current = preview.current
        if (current) current.seek(((event.clientX - box.left) / box.width) * current.length)
      }}
    >
      <div className="history-line-track">
        <div ref={fill} />
      </div>
      <span ref={clock} />
    </div>
  )
}

/**
 * Every past performance, newest first: the song, who sang, when, the score,
 * and the cover (the recording of the singer's voice) when there is one. A
 * cover can be played here, polished (noise out, studio sound in; the
 * recording itself is kept), deleted, or saved to a file.
 */
export function HistoryView({ library, attempt, onNotice }: Props) {
  const [all, setAll] = useState<Performance[] | null>(null)
  const [query, setQuery] = useState('')
  const [coversOnly, setCoversOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  // The row being asked "really delete?", and what would be deleted.
  const [asking, setAsking] = useState<{ id: string; what: 'cover' | 'entry' } | null>(null)
  const [saving, setSaving] = useState<Performance | null>(null)
  const [polishing, setPolishing] = useState<Performance | null>(null)
  const failed = useCallback(() => onNotice(t('history.failed')), [onNotice])
  const { playing, toggle, stop, preview } = useCoverPlayback(failed)

  useEffect(() => {
    void window.utabako.performances?.().then(setAll, () => setAll([]))
  }, [])

  const art = useMemo(() => new Map(library.map((song) => [song.id, song.coverUrl])), [library])
  const listed = useMemo(() => listHistory(all ?? [], { query, coversOnly }), [all, query, coversOnly])
  const totals = useMemo(() => historyTotals(all ?? []), [all])
  const when = useMemo(() => new Intl.DateTimeFormat(languageTag(), { dateStyle: 'medium', timeStyle: 'short' }), [])

  const confirm = async () => {
    if (!asking) return
    if (playing?.id === asking.id) stop()
    const after = await attempt(() => (asking.what === 'cover' ? window.utabako.deleteCover(asking.id) : window.utabako.removePerformance(asking.id)))
    if (after) setAll(after)
    setAsking(null)
  }

  return (
    <div className="library history">
      <header className="library-head">
        <div className="library-title">
          <h1>{t('nav.history')}</h1>
          {totals.count > 0 && <span>{t('history.count', { n: totals.count })}</span>}
        </div>
        <label className="search wide">
          <SearchIcon />
          <input type="search" placeholder={t('history.search')} aria-label={t('history.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="cover-seg" role="group" aria-label={t('history.filter')}>
          <button aria-pressed={!coversOnly} onClick={() => setCoversOnly(false)}>
            {t('history.filter.all')}
          </button>
          <button aria-pressed={coversOnly} onClick={() => setCoversOnly(true)}>
            {t('history.filter.covers')}
          </button>
        </div>
      </header>

      <p className="history-private">
        <span>{t('history.private')}</span>
        {totals.covers > 0 && (
          <>
            <b>{t('history.covers', { n: totals.covers, size: formatBytes(totals.bytes) })}</b>
            <button className="ghost" onClick={() => void window.utabako.revealCover()}>
              <FolderIcon />
              {t('library.reveal')}
            </button>
          </>
        )}
      </p>

      {all && all.length === 0 && <p className="history-none">{t('history.empty')}</p>}
      {all && all.length > 0 && listed.length === 0 && <p className="history-none">{t('history.noMatch')}</p>}

      <ol className="history-list">
        {listed.slice(0, limit).map((each) => {
          const state = playing?.id === each.id ? playing.state : null
          const picture = art.get(each.songId)
          return (
            <li key={each.id} data-playing={state ? 'true' : undefined}>
              <div className="history-art">{picture ? <img src={picture} alt="" /> : <span>♪</span>}</div>
              <div className="history-song">
                <strong>{each.title}</strong>
                <span>{each.artist}</span>
              </div>
              <div className="history-who">
                <SingerBadge name={each.singer} />
                <div>
                  <strong>{each.singer}</strong>
                  <time dateTime={each.at}>{when.format(new Date(each.at))}</time>
                </div>
              </div>
              <div className="history-tags">
                {each.key !== 0 && <span>{`${t('queue.key')} ${each.key > 0 ? '+' : ''}${each.key}`}</span>}
                {each.mode === 'easy' && <span>{t('settings.scoring.easy')}</span>}
                {!each.full && <span>{t('history.part')}</span>}
              </div>
              <div className="history-score">{each.score != null ? <b>{each.score.toFixed(3)}</b> : <span title={t('history.noScore')}>{t('history.noScore')}</span>}</div>

              {asking?.id === each.id ? (
                <div className="history-cover asking" role="alertdialog" aria-label={t(asking.what === 'cover' ? 'history.deleteCover.ask' : 'history.remove.ask')}>
                  <span>{t(asking.what === 'cover' ? 'history.deleteCover.ask' : 'history.remove.ask')}</span>
                  <button className="secondary danger" onClick={() => void confirm()}>
                    {t('library.delete')}
                  </button>
                  <button className="ghost" onClick={() => setAsking(null)}>
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <div className="history-cover">
                  {each.cover ? (
                    <>
                      <button className="icon round history-play" disabled={state === 'loading'} aria-label={t(state === 'playing' ? 'history.pause' : 'history.play')} title={t(state === 'playing' ? 'history.pause' : 'history.play')} onClick={() => void toggle(each)}>
                        {state === 'playing' ? <PauseIcon /> : <PlayIcon />}
                      </button>
                      <span className="history-length">{formatDuration(each.cover.seconds)}</span>
                      <button className="secondary history-polish" data-polished={each.cover.polished ? 'true' : undefined} title={t(each.cover.polished ? 'history.polished' : 'history.polish')} onClick={() => setPolishing(each)}>
                        <SparkleIcon />
                        {t('history.polishShort')}
                      </button>
                      <button className="secondary" onClick={() => setSaving(each)}>
                        <ImportIcon />
                        {t('history.save')}
                      </button>
                      <button className="icon quiet" aria-label={t('history.deleteCover')} title={t('history.deleteCover')} onClick={() => setAsking({ id: each.id, what: 'cover' })}>
                        <TrashIcon />
                      </button>
                    </>
                  ) : (
                    <span className="history-nocover" title={each.mic === 'phone' ? t('history.noCover.phone') : undefined}>
                      {each.mic === 'phone' && <PhoneIcon />}
                      {t('history.noCover')}
                    </span>
                  )}
                  <button className="icon quiet" aria-label={t('history.remove')} title={t('history.remove')} onClick={() => setAsking({ id: each.id, what: 'entry' })}>
                    <CloseIcon />
                  </button>
                </div>
              )}
              {state && state !== 'loading' && <PlayLine preview={preview} />}
            </li>
          )
        })}
      </ol>
      {listed.length > limit && (
        <p className="history-more">
          <button className="secondary" onClick={() => setLimit((now) => now + PAGE)}>
            {t('history.more', { n: Math.min(PAGE, listed.length - limit) })}
          </button>
        </p>
      )}

      {polishing && (
        <CoverPolish
          performance={polishing}
          onOpen={stop}
          onClose={() => setPolishing(null)}
          onChanged={(history, notice) => {
            setPolishing(null)
            setAll(history)
            onNotice(notice)
          }}
        />
      )}

      {saving && (
        <CoverExport
          performance={saving}
          onOpen={stop}
          onClose={() => setSaving(null)}
          onSaved={(file) => {
            setSaving(null)
            onNotice(t('export.saved', { file }))
          }}
        />
      )}
    </div>
  )
}
