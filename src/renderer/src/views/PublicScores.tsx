import { useEffect, useMemo, useRef, useState } from 'react'
import { NICKNAME_LENGTH } from '@shared/account'
import { t } from '@shared/i18n'
import type { BoardEntry, Replay } from '@shared/publicScore'
import { replayLine } from '@shared/replayView'
import { inKey } from '@shared/trace'
import type { BoardAnswer, PublishResult } from '@shared/types'

/** Why publishing did not go through, in words. */
function refusal(result: PublishResult & { ok: false }): string {
  if (result.why === 'signed out') return t('publish.signedOut')
  if (result.why === 'cloud off') return t('editor.share.cloudOff')
  if (result.why === 'too many') return t('editor.share.tooMany')
  if (result.why === 'not sung') return t('publish.notSung')
  if (result.why === 'ticket' || result.why === 'not accepted' || result.why === 'not allowed') return t('publish.refused')
  return t('editor.share.failed')
}

/**
 * The sheet that asks before a score is published. It says what will be sent
 * (a pitch trace, a name, the score) and what will not (any audio), and
 * nothing is sent until Publish is pressed.
 */
export function PublishScore({ turnId, singer, onNotice, onDone, onClose }: { turnId: string; singer: string; onNotice(text: string): void; onDone(): void; onClose(): void }) {
  const [name, setName] = useState(singer)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  useEffect(() => {
    void window.utabako.getAccount?.().then((state) => setSignedIn(state.account != null), () => setSignedIn(false))
    return window.utabako.onAccount?.((state) => setSignedIn(state.account != null))
  }, [])

  const publish = async (): Promise<void> => {
    setBusy(true)
    setProblem('')
    const result = await window.utabako.publishTurn(turnId, name).catch((): PublishResult => ({ ok: false, why: 'unreachable' }))
    setBusy(false)
    if (!result.ok) {
      // A run whose ticket is spent cannot be tried again; anything else can.
      if (result.why === 'ticket' || result.why === 'not accepted' || result.why === 'not allowed' || result.why === 'not sung') onDone()
      return setProblem(refusal(result))
    }
    onNotice(result.best ? t('publish.done', { score: Math.round(result.score) }) : t('publish.kept', { score: Math.round(result.standing ?? result.score) }))
    onDone()
    onClose()
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog share-chart" role="dialog" aria-label={t('publish.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('publish.title')}</h2>
        <p className="dialog-text">{t('publish.what')}</p>
        <p className="dialog-text share-never">{t('publish.never')}</p>
        {signedIn === false ? (
          <p className="dialog-text">{t('publish.signedOut')}</p>
        ) : (
          <label className="publish-name">
            <span>{t('publish.name')}</span>
            <input value={name} maxLength={NICKNAME_LENGTH} onChange={(event) => setName(event.target.value)} />
          </label>
        )}
        <div className="dialog-actions">
          <button className="ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={busy || signedIn !== true || !name.trim()} onClick={() => void publish()}>
            {t('publish.go')}
          </button>
        </div>
        <p className="dialog-text" role="status">
          {problem}
        </p>
      </div>
    </div>
  )
}

const day = (at: string): string => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}

/**
 * A song's public board, and the replay of any score on it. Anyone can look:
 * no account is needed. Opening it asks the relay about this song's video.
 */
export function PublicBoard({ songId, onClose }: { songId: string; onClose(): void }) {
  const [answer, setAnswer] = useState<BoardAnswer | null>(null)
  const [watching, setWatching] = useState<BoardEntry | null>(null)
  useEffect(() => {
    let current = true
    void window.utabako.publicBoard(songId).then((loaded) => current && setAnswer(loaded), () => current && setAnswer({ state: 'failed' }))
    return () => {
      current = false
    }
  }, [songId])

  const title = answer?.state === 'ok' ? t('board.title', { title: answer.title }) : t('board.open')
  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog public-board" role="dialog" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        {watching ? (
          <ReplayView entry={watching} onBack={() => setWatching(null)} />
        ) : (
          <>
            {!answer && <p className="dialog-text">{t('board.loading')}</p>}
            {answer?.state === 'none' && <p className="dialog-text">{t('board.none')}</p>}
            {answer?.state === 'failed' && <p className="dialog-text">{t('board.failed')}</p>}
            {answer?.state === 'ok' && answer.board.entries.length === 0 && <p className="dialog-text">{t(answer.board.chart ? 'board.empty' : 'board.none')}</p>}
            {answer?.state === 'ok' && answer.board.entries.length > 0 && (
              <ol className="board-places">
                {answer.board.entries.map((entry, index) => (
                  <li key={entry.id}>
                    <span className="board-place">{index + 1}</span>
                    <span className="board-singer">{entry.singer}</span>
                    <span className="board-detail">
                      {[entry.mode === 'easy' ? t('settings.scoring.easy') : '', entry.key ? t('board.key', { key: entry.key > 0 ? `+${entry.key}` : String(entry.key) }) : '', day(entry.at)].filter(Boolean).join(' · ')}
                    </span>
                    <span className="board-score">{Math.round(entry.score)}</span>
                    <button className="secondary" onClick={() => setWatching(entry)}>
                      {t('board.replay')}
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="dialog-actions">
              <button className="ghost" onClick={onClose}>
                {t('common.done')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** How many seconds of the song the replay shows at once. */
const SHOWN = 8

/**
 * One score's replay: the chart's notes as bars and the singer's pitch line
 * over them, scrolling in time. Silent: there is no sound to play, only the line.
 */
function ReplayView({ entry, onBack }: { entry: BoardEntry; onBack(): void }) {
  const [replay, setReplay] = useState<Replay | null | 'failed'>(null)
  const [playing, setPlaying] = useState(true)
  const [time, setTime] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let current = true
    void window.utabako.publicReplay(entry.id).then((loaded) => current && setReplay(loaded ?? 'failed'), () => current && setReplay('failed'))
    return () => {
      current = false
    }
  }, [entry.id])

  const drawn = useMemo(() => {
    if (!replay || replay === 'failed') return null
    const notes = inKey(replay.notes.map(([t0, d, p]) => ({ t: t0, d, p })), replay.entry.key)
    const line = replayLine(notes, replay.trace)
    return line ? { notes, line } : null
  }, [replay])

  // Start a moment before the singing does, not at the top of a silent intro.
  useEffect(() => {
    if (drawn) setTime(Math.max(drawn.line.sungFrom - 2, 0))
  }, [drawn])

  // The clock: the replay's own, since there is no sound to follow.
  useEffect(() => {
    if (!drawn || !playing) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number): void => {
      const step = (now - last) / 1000
      last = now
      setTime((at) => {
        const next = at + step
        if (next >= drawn.line.end + 1) {
          setPlaying(false)
          return drawn.line.end + 1
        }
        return next
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [drawn, playing])

  useEffect(() => {
    const surface = canvas.current
    const context = surface?.getContext('2d')
    if (!surface || !context || !drawn) return
    const ratio = window.devicePixelRatio || 1
    const width = surface.clientWidth
    const height = surface.clientHeight
    if (surface.width !== Math.round(width * ratio)) surface.width = Math.round(width * ratio)
    if (surface.height !== Math.round(height * ratio)) surface.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const { notes, line } = drawn
    // "Now" sits a third of the way across, as on the singing screen.
    const from = time - SHOWN / 3
    const x = (seconds: number) => ((seconds - from) / SHOWN) * width
    const y = (pitch: number) => height - ((pitch - line.low) / (line.high - line.low)) * height
    const bar = Math.max(height / (line.high - line.low), 4)
    context.fillStyle = 'rgba(143, 211, 255, 0.28)'
    for (const note of notes) {
      if (note.t + note.d < from || note.t > from + SHOWN) continue
      context.beginPath()
      context.roundRect(x(note.t), y(note.p) - bar / 2, Math.max(x(note.t + note.d) - x(note.t), 2), bar, bar / 2)
      context.fill()
    }
    context.strokeStyle = '#ffd25e'
    context.lineWidth = 2.5
    context.lineJoin = 'round'
    context.beginPath()
    let pen = false
    for (const point of line.points) {
      if (point.time > time) break
      if (point.time < from || point.pitch == null) {
        pen = false
        continue
      }
      if (pen) context.lineTo(x(point.time), y(point.pitch))
      else context.moveTo(x(point.time), y(point.pitch))
      pen = true
    }
    context.stroke()
    context.fillStyle = 'rgba(255, 255, 255, 0.5)'
    context.fillRect(x(time), 0, 1, height)
  }, [drawn, time])

  const end = drawn ? drawn.line.end + 1 : 0
  return (
    <>
      <p className="dialog-text">{t('board.replayOf', { name: entry.singer, score: Math.round(entry.score) })}</p>
      {replay === null && <p className="dialog-text">{t('board.loading')}</p>}
      {(replay === 'failed' || (replay && !drawn)) && <p className="dialog-text">{t('board.failed')}</p>}
      {drawn && (
        <>
          <canvas ref={canvas} className="replay-canvas" aria-label={t('board.replayOf', { name: entry.singer, score: Math.round(entry.score) })} />
          <div className="replay-controls">
            <button
              className="secondary"
              onClick={() => {
                if (!playing && time >= end) setTime(Math.max(drawn.line.sungFrom - 2, 0))
                setPlaying(!playing)
              }}
            >
              {t(playing ? 'stage.pause' : 'stage.resume')}
            </button>
            <input type="range" min={0} max={end} step={0.1} value={time} aria-label={t('board.replay')} onChange={(event) => setTime(Number(event.target.value))} />
          </div>
          <p className="dialog-text replay-silent">{t('board.silent')}</p>
        </>
      )}
      <div className="dialog-actions">
        <button className="ghost" onClick={onBack}>
          {t('board.back')}
        </button>
      </div>
    </>
  )
}
