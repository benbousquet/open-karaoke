import { t, type TextKey } from '@shared/i18n'
import { midiName } from '@shared/pitch'
import { EXERCISES, judgeRound, lengthOf, onTarget, planExercise, RangeFinder, SMALLEST_RANGE, type Exercise, type ExerciseId, type Round, type Sung, type VocalRange } from '@shared/warmup'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadMicDelay } from '../audio/calibrate'
import { Microphone } from '../audio/mic'
import { loadMicDevices } from '../audio/micDevice'
import { followOutput } from '../audio/output'
import { Tones } from '../audio/tones'
import { CloseIcon, MicIcon, WaveIcon } from '../icons'
import { glimmer, makeGlimmer, paintStar } from '../starlight'

interface Props {
  singer: string
  /** Go to the Songs page, warmed up. */
  onSongs(): void
}

// ---------------------------------------------------------------- a singer's range, kept between visits

const rangeKey = (singer: string) => `vocalRange:${singer.trim().toLowerCase()}`

function loadRange(singer: string): VocalRange | null {
  try {
    const saved = JSON.parse(localStorage.getItem(rangeKey(singer)) ?? 'null') as Partial<VocalRange> | null
    return saved && typeof saved.low === 'number' && typeof saved.high === 'number' && saved.high - saved.low >= SMALLEST_RANGE ? { low: saved.low, high: saved.high } : null
  } catch {
    return null
  }
}

/** The part of the keyboard people sing in: C2 to C6. Ranges are drawn against it. */
const KEYS_LOW = 36
const KEYS_HIGH = 84
const along = (midi: number) => Math.min(Math.max((midi - KEYS_LOW) / (KEYS_HIGH - KEYS_LOW), 0), 1)

/** A range as a lit stretch of the keyboard, with the note at each end. */
function RangeBar({ range }: { range: VocalRange }) {
  return (
    <div className="range-bar" role="img" aria-label={t('warmup.range.span', { low: midiName(range.low), high: midiName(range.high) })}>
      <div className="range-track">
        <i style={{ left: `${along(range.low) * 100}%`, width: `${(along(range.high) - along(range.low)) * 100}%` }} />
      </div>
      <div className="range-ends">
        <b>{midiName(range.low)}</b>
        <span>{t('warmup.range.octaves', { n: ((range.high - range.low) / 12).toFixed(1) })}</span>
        <b>{midiName(range.high)}</b>
      </div>
    </div>
  )
}

/** Open the microphone and the speakers for as long as a screen is up. */
async function openVoice(): Promise<{ context: AudioContext; mic: Microphone; close(): void }> {
  const allowed = await window.utabako.allowMicrophone().catch(() => false)
  if (!allowed) throw new Error('denied')
  const context = new AudioContext({ latencyHint: 'interactive' })
  const unfollow = followOutput(context)
  try {
    const mic = await Microphone.open(context, loadMicDevices()[0] ?? '')
    return {
      context,
      mic,
      close() {
        mic.close()
        unfollow()
        void context.close()
      },
    }
  } catch (error) {
    unfollow()
    void context.close()
    throw error
  }
}

// ---------------------------------------------------------------- finding the range

function RangeTest({ onDone, onCancel }: { onDone(range: VocalRange): void; onCancel(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const finder = useRef(new RangeFinder())
  const [heard, setHeard] = useState<VocalRange | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let frame = 0
    let voice: Awaited<ReturnType<typeof openVoice>> | null = null
    let cancelled = false
    finder.current = new RangeFinder()
    setHeard(null)
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let seed = 11
    const light = makeGlimmer(() => (seed = (seed * 16807) % 2147483647) / 2147483647)
    let shownNote = ''
    let shownRange = ''
    // Where the star is drawn: it eases toward the pitch instead of jumping.
    let star: number | null = null

    const draw = () => {
      frame = requestAnimationFrame(draw)
      if (!voice) return
      const now = voice.context.currentTime
      const midi = voice.mic.read()
      finder.current.push(now, midi)

      const name = midi == null ? '' : midiName(midi)
      if (name !== shownNote) setNote((shownNote = name) || null)
      const range = finder.current.heard
      const key = range ? `${range.low}-${range.high}` : ''
      if (key !== shownRange) {
        shownRange = key
        setHeard(range)
      }

      const ratio = window.devicePixelRatio || 1
      const width = element.clientWidth
      const height = element.clientHeight
      if (element.width !== Math.round(width * ratio)) {
        element.width = Math.round(width * ratio)
        element.height = Math.round(height * ratio)
      }
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.clearRect(0, 0, width, height)
      const x = (pitch: number) => 18 + along(pitch) * (width - 36)
      const middle = height / 2

      // The keyboard as a line, with a tick and a name at every C.
      c.globalAlpha = 1
      c.fillStyle = 'rgba(210,205,255,0.16)'
      c.fillRect(x(KEYS_LOW), middle - 1, x(KEYS_HIGH) - x(KEYS_LOW), 2)
      c.font = '500 11px system-ui'
      c.textAlign = 'center'
      for (let pitch = KEYS_LOW; pitch <= KEYS_HIGH; pitch++) {
        const isC = pitch % 12 === 0
        c.fillStyle = `rgba(210,205,255,${isC ? 0.5 : 0.16})`
        c.fillRect(x(pitch) - 0.5, middle - (isC ? 7 : 3), 1, isC ? 14 : 6)
        if (isC) c.fillText(midiName(pitch), x(pitch), middle + 28)
      }
      // What has been reached so far.
      if (range) {
        const band = c.createLinearGradient(x(range.low), 0, x(range.high), 0)
        band.addColorStop(0, 'rgba(166,208,255,0.9)')
        band.addColorStop(1, 'rgba(255,216,150,0.95)')
        c.fillStyle = band
        c.beginPath()
        c.roundRect(x(range.low), middle - 4, Math.max(x(range.high) - x(range.low), 3), 8, 4)
        c.fill()
      }
      // The voice itself: a star that follows the pitch.
      if (midi != null) star = star == null || still ? midi : star + (midi - star) * 0.35
      else star = null
      if (star != null) {
        if (!still) glimmer(light, now)
        paintStar(c, x(star), middle, 4.2 + voice.mic.level * 2.5, 0.95, '255,236,190', still ? 0 : light.glint, true)
        c.globalAlpha = 1
      }
    }

    openVoice()
      .then((opened) => {
        if (cancelled) return opened.close()
        voice = opened
      })
      .catch(() => !cancelled && setRefused(true))
    frame = requestAnimationFrame(draw)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      voice?.close()
    }
  }, [attempt])

  const found = heard && heard.high - heard.low >= SMALLEST_RANGE ? heard : null
  return (
    <div className="warmup-panel range-test">
      <h2>{t('warmup.range.title')}</h2>
      <p className="warmup-how">{t('warmup.range.text')}</p>
      {refused ? (
        <p className="warmup-how">{t('mic.denied')}</p>
      ) : (
        <>
          <div className="range-now" aria-live="polite">
            <span className="range-note">{note ?? '–'}</span>
            <span className="range-heard">
              {heard ? (
                <>
                  {t('warmup.range.low')} <b>{midiName(heard.low)}</b>
                  <i />
                  {t('warmup.range.high')} <b>{midiName(heard.high)}</b>
                </>
              ) : (
                t('warmup.range.listening')
              )}
            </span>
          </div>
          <canvas ref={canvas} className="range-canvas" />
          <p className="warmup-tip">{found ? t('warmup.range.enough') : heard ? t('warmup.range.needMore') : t('warmup.range.tip')}</p>
        </>
      )}
      <div className="warmup-actions">
        <button className="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <span className="spacer" />
        {!refused && (
          <button className="secondary" disabled={!heard} onClick={() => setAttempt((count) => count + 1)}>
            {t('warmup.range.restart')}
          </button>
        )}
        <button className="primary" disabled={!found} onClick={() => found && onDone(found)}>
          {t('warmup.range.use')}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- doing the exercises

interface Outcome {
  id: ExerciseId
  /** The share of each round sung on pitch. */
  rounds: number[]
}

const average = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length)

function Practice({ range, list, onDone, onStop }: { range: VocalRange; list: Exercise[]; onDone(outcomes: Outcome[]): void; onStop(): void }) {
  const plan = useMemo(() => list.map((exercise) => ({ exercise, rounds: planExercise(exercise, range) })), [list, range])
  const canvas = useRef<HTMLCanvasElement>(null)
  const [at, setAt] = useState({ exercise: 0, round: 0 })
  const [singing, setSinging] = useState(false)
  const [paused, setPaused] = useState(false)
  const [last, setLast] = useState<number | null>(null)
  const [refused, setRefused] = useState(false)
  const control = useRef({ pause: () => undefined as void, skip: () => undefined as void })
  const finished = useRef(onDone)
  finished.current = onDone

  useEffect(() => {
    let frame = 0
    let voice: Awaited<ReturnType<typeof openVoice>> | null = null
    let tones: Tones | null = null
    let cancelled = false
    const element = canvas.current!
    const c = element.getContext('2d')!
    const delay = loadMicDelay() / 1000
    const outcomes: Outcome[] = plan.map(({ exercise }) => ({ id: exercise.id, rounds: [] }))
    let exercise = 0
    let round = 0
    let began = 0
    let sung: Sung[] = []
    let wasSinging = false
    let stopped = false

    const current = (): Round => plan[exercise].rounds[round]
    /** Start the round at `exercise`/`round`: its cue and guide notes are all scheduled now. */
    const begin = () => {
      if (!voice || !tones) return
      const now = current()
      began = voice.context.currentTime + 0.12
      sung = []
      for (const cue of now.cue) tones.pluck(cue.p, began + cue.t, 0.7, now.cue.length > 2 ? 0.55 : 0.85)
      // Each step gets its note; a slide is left to the singer, who has heard its two ends.
      for (const note of now.notes) if (note.to == null) tones.pluck(note.p, began + note.t, Math.min(0.32, note.d * 0.6))
      setAt({ exercise, round })
    }
    const next = (skipExercise = false) => {
      if (skipExercise || round + 1 >= plan[exercise].rounds.length) {
        exercise++
        round = 0
      } else round++
      if (exercise >= plan.length) {
        stopped = true
        finished.current(outcomes)
        return
      }
      begin()
    }
    control.current = {
      pause: () => {
        if (!voice) return
        if (voice.context.state === 'running') {
          void voice.context.suspend()
          setPaused(true)
        } else {
          void voice.context.resume()
          setPaused(false)
        }
      },
      skip: () => {
        tones?.hush()
        setLast(null)
        next(true)
      },
    }

    const draw = () => {
      frame = requestAnimationFrame(draw)
      if (!voice || stopped) return
      const now = current()
      const time = voice.context.currentTime - began
      const running = voice.context.state === 'running'
      if (running) {
        const midi = voice.mic.read()
        sung.push({ t: time - delay, midi })
        const isSinging = time >= now.notes[0].t
        if (isSinging !== wasSinging) setSinging((wasSinging = isSinging))
      }

      // ---- the round, drawn left to right
      const ratio = window.devicePixelRatio || 1
      const width = element.clientWidth
      const height = element.clientHeight
      if (element.width !== Math.round(width * ratio)) {
        element.width = Math.round(width * ratio)
        element.height = Math.round(height * ratio)
      }
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.clearRect(0, 0, width, height)
      const pitches = now.notes.flatMap((note) => [note.p, note.to ?? note.p])
      const low = Math.min(...pitches) - 3
      const high = Math.max(...pitches) + 3
      const x = (seconds: number) => 46 + (seconds / now.length) * (width - 62)
      const y = (pitch: number) => height - 14 - ((Math.min(Math.max(pitch, low), high) - low) / (high - low)) * (height - 28)

      // A faint line for each pitch asked for, named at the left.
      c.font = '500 11px system-ui'
      c.textAlign = 'right'
      c.textBaseline = 'middle'
      for (const pitch of [...new Set(pitches)]) {
        c.fillStyle = 'rgba(210,205,255,0.09)'
        c.fillRect(46, y(pitch) - 0.5, width - 62, 1)
        c.fillStyle = 'rgba(210,205,255,0.5)'
        c.fillText(midiName(pitch), 38, y(pitch))
      }
      // The cue: stars where the guide notes sounded.
      for (const cue of now.cue) paintStar(c, x(cue.t + 0.05), y(cue.p), 2.6, time > cue.t ? 0.9 : 0.35, '190,222,255', 0, true)
      c.globalAlpha = 1
      // What to sing: a bar for a held note, a slope for a slide. Gold once it has been sung.
      c.lineCap = 'round'
      for (const note of now.notes) {
        const during = sung.filter((reading) => reading.t >= note.t && reading.t <= note.t + note.d)
        const done = during.length > 0 && during.filter((reading) => onTarget(note, reading.t, reading.midi)).length / during.length >= 0.4
        c.strokeStyle = done ? 'rgba(255,207,58,0.95)' : time > note.t + note.d ? 'rgba(200,190,255,0.22)' : 'rgba(200,190,255,0.5)'
        c.lineWidth = note.to == null ? 10 : 7
        c.beginPath()
        c.moveTo(x(note.t) + 6, y(note.p))
        c.lineTo(x(note.t + note.d) - 6, y(note.to ?? note.p))
        c.stroke()
      }
      // The voice: a dot for every reading, bright where it was on the note.
      for (const reading of sung) {
        if (reading.midi == null || reading.t < 0) continue
        const note = now.notes.find((each) => reading.t >= each.t && reading.t <= each.t + each.d)
        const on = note != null && onTarget(note, reading.t, reading.midi)
        c.fillStyle = on ? 'rgba(255,244,214,0.95)' : 'rgba(83,224,255,0.55)'
        c.fillRect(x(reading.t) - 1.2, y(reading.midi) - 1.2, 2.4, 2.4)
      }
      // The cursor.
      if (time >= 0 && time <= now.length) {
        c.fillStyle = 'rgba(83,224,255,0.9)'
        c.fillRect(x(time) - 0.75, 6, 1.5, height - 12)
      }

      if (running && time >= now.length) {
        const result = judgeRound(now, sung)
        outcomes[exercise].rounds.push(result.share)
        setLast(result.share)
        next()
      }
    }

    openVoice()
      .then((opened) => {
        if (cancelled) return opened.close()
        voice = opened
        tones = new Tones(opened.context)
        begin()
      })
      .catch(() => !cancelled && setRefused(true))
    frame = requestAnimationFrame(draw)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      tones?.hush()
      voice?.close()
    }
  }, [plan])

  // Space pauses, as it does a song.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) return
      if (event.code === 'Space') {
        event.preventDefault()
        control.current.pause()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const now = plan[Math.min(at.exercise, plan.length - 1)]
  const round = now.rounds[Math.min(at.round, now.rounds.length - 1)]
  return (
    <div className="warmup-panel practice">
      <header className="practice-head">
        <div>
          <h2>{t(`warmup.ex.${now.exercise.id}` as TextKey)}</h2>
          <p className="warmup-how">{t(`warmup.ex.${now.exercise.id}.how` as TextKey)}</p>
        </div>
        <button className="icon quiet" aria-label={t('warmup.stop')} title={t('warmup.stop')} onClick={onStop}>
          <CloseIcon />
        </button>
      </header>
      {refused ? (
        <p className="warmup-how">{t('mic.denied')}</p>
      ) : (
        <>
          <div className="practice-status" aria-live="polite">
            <span className="tag" data-phase={paused ? 'paused' : singing ? 'sing' : 'listen'}>
              {paused ? t('stage.paused') : singing ? t('warmup.sing') : t('warmup.listen')}
            </span>
            <span>{t('warmup.round', { n: at.round + 1, total: now.rounds.length })}</span>
            <span className="practice-key">{t('warmup.from', { note: midiName(round.root) })}</span>
            <span className="spacer" />
            {last != null && <span className="practice-last">{t('warmup.onPitch', { n: Math.round(last * 100) })}</span>}
          </div>
          <canvas ref={canvas} className="practice-canvas" />
          {plan.length > 1 && (
            <ol className="practice-steps">
              {plan.map(({ exercise }, index) => (
                <li key={exercise.id} data-state={index < at.exercise ? 'done' : index === at.exercise ? 'now' : 'next'}>
                  {t(`warmup.ex.${exercise.id}` as TextKey)}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <div className="warmup-actions">
        <button className="ghost" onClick={onStop}>
          {t('warmup.stop')}
        </button>
        <span className="spacer" />
        {!refused && (
          <>
            <button className="secondary" onClick={() => control.current.pause()}>
              {paused ? t('stage.resume') : t('stage.pause')}
            </button>
            <button className="secondary" onClick={() => control.current.skip()}>
              {at.exercise + 1 < plan.length ? t('warmup.skip') : t('warmup.finish')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- the page

type Screen = { kind: 'menu' } | { kind: 'range' } | { kind: 'practice'; list: Exercise[] } | { kind: 'summary'; outcomes: Outcome[] }

const seconds = (exercise: Exercise, range: VocalRange) => lengthOf(planExercise(exercise, range))
const duration = (total: number) => (total >= 90 ? t('warmup.minutes', { n: Math.round(total / 60) }) : t('warmup.seconds', { n: Math.round(total / 5) * 5 }))

export function WarmupView({ singer, onSongs }: Props) {
  const [range, setRange] = useState<VocalRange | null>(() => loadRange(singer))
  const [screen, setScreen] = useState<Screen>({ kind: 'menu' })
  // Each singer has their own range: someone else's name brings theirs, or the test.
  useEffect(() => {
    setRange(loadRange(singer))
    setScreen({ kind: 'menu' })
  }, [singer])

  const keepRange = useCallback(
    (found: VocalRange) => {
      localStorage.setItem(rangeKey(singer), JSON.stringify(found))
      setRange(found)
      setScreen({ kind: 'menu' })
    },
    [singer],
  )
  const menu = useCallback(() => setScreen({ kind: 'menu' }), [])
  const summarise = useCallback((outcomes: Outcome[]) => setScreen({ kind: 'summary', outcomes }), [])

  return (
    <div className="library warmup">
      <header className="library-head">
        <div className="library-title">
          <h1>{t('nav.warmup')}</h1>
          {singer.trim() && <span>{singer.trim()}</span>}
        </div>
      </header>

      {screen.kind === 'range' && <RangeTest onDone={keepRange} onCancel={menu} />}
      {screen.kind === 'practice' && range && <Practice range={range} list={screen.list} onDone={summarise} onStop={menu} />}

      {screen.kind === 'summary' && (
        <div className="warmup-panel warmup-summary">
          <h2>{t('warmup.done')}</h2>
          <p className="warmup-how">{t('warmup.doneText')}</p>
          <ul>
            {screen.outcomes
              .filter((outcome) => outcome.rounds.length > 0)
              .map((outcome) => (
                <li key={outcome.id}>
                  <span>{t(`warmup.ex.${outcome.id}` as TextKey)}</span>
                  <div className="summary-bar">
                    <i style={{ width: `${Math.round(average(outcome.rounds) * 100)}%` }} />
                  </div>
                  <b>{t('warmup.onPitch', { n: Math.round(average(outcome.rounds) * 100) })}</b>
                </li>
              ))}
          </ul>
          <div className="warmup-actions">
            <button className="ghost" onClick={menu}>
              {t('common.back')}
            </button>
            <span className="spacer" />
            <button className="primary" onClick={onSongs}>
              {t('nav.find')}
            </button>
          </div>
        </div>
      )}

      {screen.kind === 'menu' && !range && (
        <div className="warmup-panel warmup-first">
          <div className="warmup-mark">
            <MicIcon />
          </div>
          <h2>{t('warmup.range.title')}</h2>
          <p className="warmup-how">{t('warmup.intro')}</p>
          <p className="warmup-how">{t('warmup.range.why')}</p>
          <button className="primary" onClick={() => setScreen({ kind: 'range' })}>
            {t('warmup.range.start')}
          </button>
        </div>
      )}

      {screen.kind === 'menu' && range && (
        <>
          <section className="warmup-range">
            <div className="warmup-range-text">
              <h2>{t('warmup.range.yours')}</h2>
              <p>{t('warmup.range.fitted')}</p>
            </div>
            <RangeBar range={range} />
            <button className="ghost" onClick={() => setScreen({ kind: 'range' })}>
              {t('warmup.range.again')}
            </button>
          </section>

          <section className="warmup-all">
            <div>
              <h2>{t('warmup.all')}</h2>
              <p>
                {t('warmup.allText', { n: EXERCISES.length })} {duration(EXERCISES.reduce((sum, exercise) => sum + seconds(exercise, range), 0))}
              </p>
            </div>
            <button className="primary" onClick={() => setScreen({ kind: 'practice', list: EXERCISES })}>
              {t('warmup.startAll')}
            </button>
          </section>

          <ul className="warmup-list">
            {EXERCISES.map((exercise, index) => (
              <li key={exercise.id}>
                <span className="warmup-number">{index + 1}</span>
                <div className="warmup-text">
                  <b>{t(`warmup.ex.${exercise.id}` as TextKey)}</b>
                  <p>{t(`warmup.ex.${exercise.id}.how` as TextKey)}</p>
                </div>
                <span className="warmup-length">{duration(seconds(exercise, range))}</span>
                <button className="secondary" onClick={() => setScreen({ kind: 'practice', list: [exercise] })}>
                  {t('warmup.start')}
                </button>
              </li>
            ))}
          </ul>
          <p className="warmup-tip">
            <WaveIcon /> {t('warmup.speakers')}
          </p>
        </>
      )}
    </div>
  )
}
