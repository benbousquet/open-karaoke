import { useEffect, useRef, useSyncExternalStore } from 'react'
import { LyricsLines, type LyricsHandle } from '../../renderer/src/stage/LyricsLines'
import { PitchLane } from '../../renderer/src/stage/PitchLane'
import { clock as formatTime } from '../lib/format'
import { localClock, type DrawnFeed } from '../lib/drawn'
import { useRemote } from '../remote'

/**
 * The host's singing screen, drawn here.
 *
 * The host sends no picture in this kind of watch party: only the sound, and
 * what its singing screen is showing as numbers (see src/shared/stageFeed.ts).
 * The notes, the line each voice traces and the lyrics are drawn by the same
 * code the app uses, at this screen's own sharpness, and moved on by this
 * device's clock so that they keep time with the sound as it is heard here.
 *
 * What is not here: the song's own video behind the words (that would be a
 * picture again), and the screens between songs.
 */
export function DrawnStage({ feed }: { feed: DrawnFeed }) {
  const { t } = useRemote()
  const { song, mode, result } = useSyncExternalStore(feed.subscribe, feed.read)
  const canvas = useRef<HTMLCanvasElement>(null)
  const lyrics = useRef<LyricsHandle>(null)
  const lane = useRef<PitchLane | null>(null)
  const combo = useRef<HTMLElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const progress = useRef<HTMLElement>(null)
  const glow = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)

  // The notes: made again for each song, and measured again whenever the box changes size.
  useEffect(() => {
    const element = canvas.current
    if (!song || mode === 'off' || !element) return
    const made = new PitchLane(element, feed.melody, song.lines)
    lane.current = made
    const watching = new ResizeObserver(() => made.resize())
    watching.observe(element)
    return () => {
      watching.disconnect()
      lane.current = null
    }
  }, [feed, song, mode])

  // Once a frame: catch up with what is being heard, and draw it.
  useEffect(() => {
    let handle = 0
    let rekeyed = feed.rekeyed
    let lastHud = 0
    const draw = (now: number): void => {
      handle = requestAnimationFrame(draw)
      const time = feed.advance(localClock())
      if (time == null) return
      if (feed.rekeyed !== rekeyed) {
        rekeyed = feed.rekeyed
        lane.current?.rekey()
      }
      lane.current?.draw(time, feed.score, feed.trail, feed.voices, feed.vibrato, feed.events)
      lyrics.current?.update(time)
      if (glow.current) glow.current.style.opacity = String(0.25 + feed.level * 0.75)
      if (now - lastHud < 150) return
      lastHud = now
      if (combo.current) combo.current.textContent = String(feed.combo)
      const sung = Math.max(time - feed.start, 0)
      if (clock.current) clock.current.textContent = feed.length > 0 ? `${formatTime(sung)} / ${formatTime(feed.length)}` : ''
      // For whoever is trying the experiment out: how it is going, readable from the page's inspector.
      if (box.current) Object.assign(box.current.dataset, { exact: String(feed.clock.isExact), delay: String(feed.clock.delay), shown: String(feed.shownFrames), late: String(feed.lateFrames), hostLag: String(feed.hostLag), waiting: String(feed.waitingCount), received: String(feed.received), time: time.toFixed(3) })
      if (progress.current) progress.current.style.width = `${feed.length > 0 ? Math.min(sung / feed.length, 1) * 100 : 0}%`
    }
    handle = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(handle)
  }, [feed])

  if (!song) {
    return (
      <div className="drawn idle">
        <p>{t('watchDrawnWaiting')}</p>
      </div>
    )
  }
  return (
    <div className="drawn" data-mode={mode} ref={box}>
      <div className="drawn-glow" ref={glow} aria-hidden="true" />
      <header className="drawn-strip">
        <span className="drawn-song">
          <b>{song.title}</b>
          {song.artist && <span>{song.artist}</span>}
        </span>
        <span className="drawn-singer">{song.singer}</span>
        {mode !== 'off' && (
          <span className="drawn-combo">
            {t('watchCombo')} <b ref={combo}>0</b>
          </span>
        )}
      </header>
      {mode !== 'off' && (
        <div className="drawn-lane">
          <canvas ref={canvas} />
        </div>
      )}
      <LyricsLines ref={lyrics} lines={song.lines} labels={{ none: t('watchNoLyrics'), interlude: t('watchInterlude') }} />
      <footer className="drawn-foot">
        <div className="drawn-progress">
          <i ref={progress} />
        </div>
        <span ref={clock} />
      </footer>
      {result && (
        <div className="drawn-result" role="status">
          <span>{song.singer}</span>
          {result.score != null && <b>{result.score.toFixed(3)}</b>}
          <span>{song.title}</span>
        </div>
      )}
    </div>
  )
}
