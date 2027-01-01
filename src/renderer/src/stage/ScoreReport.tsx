import { t } from '@shared/i18n'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Analysis } from '@shared/analysis'
import { sameSinger, type Standing } from '@shared/scoreboard'
import type { ScoreSummary } from '@shared/scoring'
import { TECHNIQUE_ART } from '@shared/techniqueArt'
import { TECHNIQUES } from '@shared/techniques'
import type { QueueItem } from '@shared/types'
import type { VoiceReport } from '@shared/voice'
import type { TimingChange } from '@shared/autoDelay'
import { crash, drumRoll, tick } from '../audio/fanfare'
import { followOutput } from '../audio/output'
import { effects } from '../efficiency'
import { StarIcon } from '../icons'
import { Burst, type BurstHandle } from './Burst'
import { VoicePanel } from './VoicePanel'
import { WinterSky } from './WinterSky'

// The 3D digits bring a whole 3D library with them. It is fetched when a score first needs it,
// not when the app opens, and not at all in efficiency mode.
const Score3D = lazy(() => import('./Score3D').then((module) => ({ default: module.Score3D })))

interface Props {
  title: string
  artist: string
  singer: string
  summary: ScoreSummary
  analysis: Analysis
  /** Loudness, tone and pitch habits: the second page. */
  voice: VoiceReport
  /** Scoring was switched off for this run. */
  off?: boolean
  /** Microphone delays that were changed to fit this run. */
  timing?: TimingChange[]
  /** False when there was no microphone, so there is nothing to report. */
  scored: boolean
  /** What this run did to the song's board; 'partial' if it stopped too early to count. */
  standing: Standing | 'partial' | null
  upNext: QueueItem | null
  onAgain(): void
  onNext(): void
  onClose(): void
}

/** When the first digit locks, and how long after it each further digit locks (ms). */
const FIRST_LOCK = 1500
const LOCK_GAP = 280
/** With someone waiting, the next song starts by itself this long after the score lands. */
const AUTO_NEXT_SECONDS = 8
/** How long the score has the screen to itself before the voice page takes over. */
const VOICE_AFTER_SECONDS = 3
/** Scores from here up get the bigger chord, a fall of lit snow, and the sun at its highest. */
const GRAND_SCORE = 85

function tier(score: number): string {
  if (score >= 90) return t('report.tier5')
  if (score >= 78) return t('report.tier4')
  if (score >= 62) return t('report.tier3')
  if (score >= 40) return t('report.tier2')
  return t('report.tier1')
}

function tuning(offset: number): string {
  if (Math.abs(offset) < 0.15) return t('report.onPitch')
  if (Math.abs(offset) < 0.4) return t(offset > 0 ? 'report.bitSharp' : 'report.bitFlat')
  return t(offset > 0 ? 'report.verySharp' : 'report.veryFlat')
}

/**
 * The score as spinning digits that lock in one at a time, left to right.
 * Returns the characters to show and how many digits have locked so far.
 */
function useRollingScore(target: number, instant: boolean, onLock: (index: number, last: boolean) => void) {
  const final = target.toFixed(3)
  const digitCount = final.replace('.', '').length
  const [state, setState] = useState({ text: instant ? final : final.replace(/\d/g, '0'), locked: instant ? digitCount : 0 })
  const notify = useRef(onLock)
  notify.current = onLock

  useEffect(() => {
    if (instant) {
      setState({ text: final, locked: digitCount })
      return
    }
    const begin = performance.now()
    let frame = 0
    let locked = 0
    let lastSpin = 0
    const step = (now: number) => {
      const elapsed = now - begin
      const shouldBeLocked = Math.min(Math.max(Math.floor((elapsed - FIRST_LOCK) / LOCK_GAP) + 1, 0), digitCount)
      while (locked < shouldBeLocked) {
        locked++
        notify.current(locked - 1, locked === digitCount)
      }
      if (now - lastSpin > 45 || locked === digitCount) {
        lastSpin = now
        let seen = 0
        const text = Array.from(final, (char) => {
          if (char === '.') return char
          return seen++ < locked ? char : String(Math.floor(Math.random() * 10))
        }).join('')
        setState({ text, locked })
      }
      if (locked < digitCount) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [final, digitCount, instant])

  return { ...state, done: state.locked === digitCount }
}

const SIZE = 300
const CENTRE = SIZE / 2
const REACH = 100
/** Where along an arm its pairs of branches grow, as shares of a full arm. An arm only has those it is long enough to reach. */
const TWIGS = [0.3, 0.55, 0.8]

/**
 * The skills as a snow crystal: one arm for each, and the better the skill the
 * longer its arm and the more branches it has grown. No two singers make the
 * same one. A faint dotted line shows how far each arm could reach.
 */
function SkillCrystal({ skills }: { skills: { name: string; value: number | null }[] }) {
  const count = skills.length
  const best = Math.max(...skills.map((skill) => skill.value ?? 0))
  return (
    <svg className="skill-crystal" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Skill chart">
      {skills.map((skill, arm) => {
        const turn = (360 * arm) / count
        const share = Math.min(Math.max((skill.value ?? 0) / 100, 0), 1)
        const tip = CENTRE - REACH * share
        return (
          // Every arm is drawn pointing up, then turned to its place.
          <g key={skill.name} transform={`rotate(${turn} ${CENTRE} ${CENTRE})`}>
            <line x1={CENTRE} y1={CENTRE - 10} x2={CENTRE} y2={CENTRE - REACH} className="crystal-reach" />
            <circle cx={CENTRE} cy={CENTRE - REACH} r="2" className="crystal-end" />
            {skill.value != null && share > 0.04 && (
              <g className={`crystal-arm ${skill.value >= best ? 'best' : ''}`} style={{ ['--arm' as string]: arm }}>
                <line x1={CENTRE} y1={CENTRE} x2={CENTRE} y2={tip} className="halo" />
                <line x1={CENTRE} y1={CENTRE} x2={CENTRE} y2={tip} />
                {TWIGS.filter((at) => at <= share - 0.08).map((at) => {
                  const from = CENTRE - REACH * at
                  // Shorter toward the tip, and never longer than the arm has left.
                  const long = Math.min(REACH * 0.2 * (1 - at * 0.45), (share - at) * REACH * 1.1)
                  return [-1, 1].map((side) => <line key={`${at}${side}`} x1={CENTRE} y1={from} x2={CENTRE + side * long * 0.82} y2={from - long * 0.58} className="twig" />)
                })}
                <path d={`M${CENTRE} ${tip - 6}l4.5 6-4.5 6-4.5-6z`} className="tip" />
              </g>
            )}
          </g>
        )
      })}
      <circle cx={CENTRE} cy={CENTRE} r="4.5" className="crystal-heart" />
      {skills.map((skill, arm) => {
        const angle = (2 * Math.PI * arm) / count - Math.PI / 2
        const x = CENTRE + Math.cos(angle) * REACH * 1.3
        const edge = CENTRE + Math.sin(angle) * REACH * 1.3
        // Two lines of text hang below their anchor: lift the upper labels and
        // drop the lower ones so each clears the arm's end by the same amount.
        const y = edge + (edge > CENTRE ? 10 : -6)
        return (
          <text key={skill.name} x={x} y={y} textAnchor="middle" className="crystal-label">
            <tspan x={x}>{skill.name}</tspan>
            <tspan x={x} dy="1.15em" className="crystal-value">
              {skill.value == null ? '–' : Math.round(skill.value)}
            </tspan>
          </text>
        )
      })}
    </svg>
  )
}

/** A number that counts up from zero once `run` turns true. */
function CountUp({ to, run, delay }: { to: number; run: boolean; delay: number }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (!run) return setShown(0)
    let frame = 0
    const begin = performance.now() + delay
    const step = (now: number) => {
      const progress = Math.min(Math.max((now - begin) / 700, 0), 1)
      setShown(Math.round(to * (1 - (1 - progress) ** 3)))
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [to, run, delay])
  return <>{shown}</>
}

const points = (score: number) => score.toFixed(3)

/** The headline and the line under it: what this run did to the board. */
function verdict(standing: Standing): { headline: string; detail: string; win: boolean } {
  const { entry, place, singers, first, record, personalBest, previousOwn, previousTop, board } = standing
  if (first) return { headline: t('report.firstStar'), detail: t('report.firstStarText'), win: true }
  if (record && previousTop) {
    const by = points(entry.score - previousTop.score)
    return sameSinger(previousTop.singer, entry.singer)
      ? { headline: t('report.newRecord'), detail: t('report.beatOwn', { by }), win: true }
      : { headline: t('report.newStar'), detail: t('report.beat', { singer: previousTop.singer, score: points(previousTop.score), by }), win: true }
  }
  const leader = board[0]
  const own = personalBest ? entry.score : (previousOwn ?? entry.score)
  if (place === 1) return { headline: t('report.place', { place, n: singers }), detail: t('report.stillStar', { score: points(own) }), win: false }
  const behind = t('report.behind', { by: points(leader.score - own), singer: leader.singer })
  if (personalBest) return { headline: t('report.personalBest'), detail: `${t('report.place', { place, n: singers })}, ${behind}`, win: false }
  return { headline: t('report.place', { place, n: singers }), detail: `${t('report.ownBest', { score: points(own) })}, ${behind}`, win: false }
}

/** The top three, plus this singer's own line when it is further down. */
function StandingCard({ standing }: { standing: Standing }) {
  const { headline, detail, win } = verdict(standing)
  const own = standing.personalBest ? standing.entry.score : (standing.previousOwn ?? standing.entry.score)
  const rows = standing.board.slice(0, 3).map((entry, index) => ({ place: index + 1, singer: entry.singer, score: entry.score, easy: entry.mode === 'easy' }))
  if (standing.place > 3) rows.push({ place: standing.place, singer: standing.entry.singer, score: own, easy: false })
  return (
    <div className={`standing arrives ${win ? 'win' : ''}`} style={arrive(3)}>
      <div className="standing-headline">
        {win && <StarIcon />}
        {headline}
      </div>
      <div className="standing-detail">{detail}</div>
      {standing.singers > 1 && (
        <ol className="standing-board">
          {rows.map((row) => (
            <li key={row.place} className={sameSinger(row.singer, standing.entry.singer) ? 'you' : undefined}>
              <span>{row.place === 1 ? <StarIcon /> : row.place}</span>
              <span>
                {row.singer}
                {row.easy && <i className="easy-mark">{t('score.easy')}</i>}
              </span>
              <b>{points(row.score)}</b>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Sets the order things arrive in once the score is revealed. */
const arrive = (order: number): CSSProperties => ({ ['--order' as string]: order })

/**
 * The results screen, played as a short show on a winter night:
 * a drum roll while the digits spin as blocks of ice, each one turning to gold
 * with a tick as it locks, then a crash as the score lands: the ice breaks,
 * the aurora flares, the low sun comes up behind the snow, and the breakdown
 * arrives piece by piece. Click or press Space to skip straight to the end.
 */
export function ScoreReport({ title, artist, singer, summary, analysis, voice, scored, off, timing, standing, upNext, onAgain, onNext, onClose }: Props) {
  const hasScore = scored && summary.notesTotal > 0
  // Reduced motion, or efficiency mode: the score is simply there, with no roll, no breaking ice and no fanfare of particles.
  const look = useRef(effects()).current
  const calm = look.still || !look.report.show
  const [skipped, setSkipped] = useState(calm || !hasScore)
  const burst = useRef<BurstHandle>(null)
  const digits = useRef<HTMLDivElement>(null)
  const sound = useRef<AudioContext | null>(null)
  const volume = useRef(Math.min(Number(localStorage.getItem('backingVolume') ?? 1) || 0, 1) * 0.3)
  const grand = summary.score >= GRAND_SCORE
  // Real 3D digits where the machine can draw them; the flat ones otherwise.
  const [flat, setFlat] = useState(!look.report.digits3d)
  const noWebGL = useCallback(() => setFlat(true), [])
  const [holding, setHolding] = useState(false)
  // The score page, or the closer look at the voice.
  // With scoring off there is no score page: the look at the voice is the whole screen.
  const [page, setPage] = useState<'score' | 'voice'>(off ? 'voice' : 'score')
  const hasVoice = (hasScore || off === true) && (voice.pitch != null || voice.volume != null)
  // Once someone picks a page themselves, the screen stops changing by itself.
  const [chosen, setChosen] = useState(false)
  // When the voice page took over by itself (0 until then).
  const [swappedAt, setSwappedAt] = useState(0)
  const reveal = useCallback(() => {
    if (sound.current && volume.current > 0) crash(sound.current, volume.current, grand)
    if (calm) return
    const box = digits.current?.getBoundingClientRect()
    const x = box ? (box.left + box.width / 2) / window.innerWidth : 0.3
    const y = box ? (box.top + box.height / 2) / window.innerHeight : 0.4
    burst.current?.fire(x, y, grand ? 170 : 90)
    burst.current?.rain(grand)
    // More ice breaking around the screen, for longer after a top score.
    const rounds = grand ? 14 : 5
    for (let round = 1; round <= rounds; round++) {
      fireworks.current.push(
        window.setTimeout(() => burst.current?.fire(0.12 + Math.random() * 0.76, 0.12 + Math.random() * 0.5, 34 + Math.random() * 30), 350 + round * (grand ? 620 : 480) + Math.random() * 200),
      )
    }
  }, [calm, grand])

  const fireworks = useRef<number[]>([])
  useEffect(() => () => fireworks.current.forEach(clearTimeout), [])

  const roll = useRollingScore(summary.score, skipped, (index, last) => {
    if (last) return reveal()
    if (sound.current && volume.current > 0) tick(sound.current, volume.current * 0.6, index * 2)
    // A few chips of ice from each digit as it locks.
    const box = digits.current?.getBoundingClientRect()
    if (box && !calm) burst.current?.fire((box.left + box.width * (0.12 + index * 0.17)) / window.innerWidth, (box.top + box.height * 0.5) / window.innerHeight, 12)
  })

  // When the score landed (0 until then). The countdown to the next song starts from here.
  const rollDone = useRef(false)
  rollDone.current = roll.done
  const [revealedAt, setRevealedAt] = useState(0)
  useEffect(() => {
    if (roll.done) setRevealedAt(performance.now())
  }, [roll.done])

  // ---- moving on by itself
  // Once the score is in and someone is waiting, a countdown starts and the
  // next song begins when it runs out. Pressing Wait, or changing the style,
  // stops it: the screen then stays until someone chooses what to do.
  const [remaining, setRemaining] = useState<number | null>(null)
  const startNext = useRef(onNext)
  startNext.current = onNext
  const waitingId = upNext?.id
  useEffect(() => {
    if (!waitingId || holding) return setRemaining(null)
    if (!rollDone.current) return
    const ends = performance.now() + AUTO_NEXT_SECONDS * 1000
    setRemaining(AUTO_NEXT_SECONDS)
    const timer = setInterval(() => {
      const left = Math.ceil((ends - performance.now()) / 1000)
      if (left > 0) return setRemaining(left)
      clearInterval(timer)
      startNext.current()
    }, 200)
    return () => clearInterval(timer)
    // The voice page gets the whole countdown too, so it starts over when that page comes up.
  }, [waitingId, holding, revealedAt, swappedAt])

  // ---- on to the voice page by itself
  // The score has its moment, then the closer look at the voice comes up without anyone asking.
  const swapSoon = revealedAt > 0 && hasVoice && !chosen && page === 'score'
  useEffect(() => {
    if (!swapSoon) return
    const timer = setTimeout(() => {
      setPage('voice')
      setSwappedAt(performance.now())
    }, VOICE_AFTER_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [swapSoon])

  // Taking a song's star gets a second burst, a moment after the score lands.
  const won = standing != null && standing !== 'partial' && standing.record
  useEffect(() => {
    if (!won || !revealedAt || calm) return
    const timers = [900, 1500, 2100].map((delay, index) =>
      window.setTimeout(() => {
        burst.current?.fire(0.2 + index * 0.3, 0.3, 110)
        if (index === 0) burst.current?.rain(true)
      }, delay),
    )
    return () => timers.forEach(clearTimeout)
  }, [won, revealedAt, calm])

  useEffect(() => {
    if (!hasScore || calm) return
    const context = new AudioContext()
    const unfollowOutput = followOutput(context)
    sound.current = context
    const lockCount = summary.score.toFixed(3).replace('.', '').length
    if (volume.current > 0) drumRoll(context, (FIRST_LOCK + LOCK_GAP * (lockCount - 1)) / 1000, volume.current * 0.5)
    return () => {
      sound.current = null
      unfollowOutput()
      void context.close()
    }
  }, [hasScore, calm, summary.score])

  const skip = useCallback(() => {
    if (roll.done || skipped) return
    void sound.current?.close()
    sound.current = null
    setSkipped(true)
  }, [roll.done, skipped])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      event.stopPropagation()
      event.preventDefault()
      skip()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [skip])

  // Digits lock left to right; the point locks along with the digit before it.
  const point = roll.text.indexOf('.')
  let digitsSoFar = 0
  const characters = Array.from(roll.text, (char, index) => {
    const locked = char === '.' ? digitsSoFar <= roll.locked : digitsSoFar++ < roll.locked
    return { char, locked, small: index >= point }
  })
  const skills = [
    { name: t('report.pitch'), value: analysis.pitch },
    { name: t('report.stability'), value: analysis.stability },
    { name: t('technique.longTone'), value: analysis.longTone },
    { name: t('technique.vibrato'), value: analysis.vibrato },
    { name: t('report.dynamics'), value: analysis.dynamics },
    { name: t('report.timing'), value: analysis.timing },
  ]

  return (
    <div className={`report ${roll.done ? 'revealed' : 'rolling'} ${grand ? 'grand' : ''} ${won ? 'won' : ''}`} onClick={skip}>
      {/* The sun comes up as far as the score earned; with no score to show it stays a glow on the snow. */}
      <WinterSky bright={roll.done} sun={hasScore && !off ? Math.min(Math.max((summary.score - 30) / (GRAND_SCORE - 30), 0.12), 1) : 0.3} />
      {/* The moment the score lands: a flash, two rings spreading out, and a glint crossing the screen. */}
      <div className="impact" aria-hidden="true">
        <i className="flash" />
        <i className="ring" />
        <i className="ring late" />
        <i className="glint" />
      </div>
      {!calm && <Burst ref={burst} />}

      <header className="report-head">
        <div className="report-singer">{singer}</div>
        <div className="report-song">
          {title}
          {artist && <span>{artist}</span>}
        </div>
        {hasVoice && !off && (
          <div className="report-tabs" role="tablist" onClick={(event) => event.stopPropagation()}>
            {(['score', 'voice'] as const).map((option) => (
              <button
                key={option}
                role="tab"
                aria-selected={page === option}
                className={option === 'voice' && swapSoon ? 'soon' : undefined}
                style={{ ['--soon' as string]: `${VOICE_AFTER_SECONDS}s` }}
                onClick={() => {
                  skip()
                  setPage(option)
                  // Someone is reading: nothing moves on until they say so.
                  setChosen(true)
                  setHolding(true)
                }}
              >
                {t(option === 'score' ? 'report.tabScore' : 'report.tabVoice')}
              </button>
            ))}
          </div>
        )}
      </header>

      {page === 'voice' && hasVoice && (
        <div className="report-voice">
          {!off && (
            <div className="voice-score">
              <b>{summary.score.toFixed(3)}</b>
              {t('report.points')}
              <span>{tier(summary.score)}</span>
            </div>
          )}
          <VoicePanel voice={voice} />
        </div>
      )}
      {hasScore ? (
        <div className="report-body" hidden={page !== 'score'}>
          <div className="report-score">
            {/* Each character is its own solid block so it can spin and lock on its own. */}
            <div className="score-3d" ref={digits} role="img" aria-label={`${summary.score.toFixed(3)} ${t('report.points')}`}>
              {!flat && (
                <Suspense fallback={null}>
                  <Score3D text={roll.text} locked={roll.locked} revealed={roll.done} grand={grand} onUnavailable={noWebGL} />
                </Suspense>
              )}
              {!flat && <span className="score-unit solid">{t('report.points')}</span>}
              <div className="score-digits" aria-hidden="true" hidden={!flat}>
                {characters.map(({ char, locked, small }, index) => (
                  <span key={index} className={`digit ${small ? 'small' : ''} ${locked ? 'locked' : 'spinning'} ${char === '.' ? 'dot' : ''}`} data-char={char}>
                    <span className="face">{char}</span>
                  </span>
                ))}
                <span className="score-unit">{t('report.points')}</span>
              </div>
            </div>
            <div className="tier-mark" aria-hidden={!roll.done}>
              {tier(summary.score)}
            </div>

            <div className="report-under">
            <table className="report-facts arrives" style={arrive(4)}>
              <tbody>
                <tr>
                  <th>{t('report.notesHit')}</th>
                  <td>{t('report.outOf', { a: summary.notesHit, b: summary.notesTotal })}</td>
                </tr>
                <tr>
                  <th>{t('report.bestCombo')}</th>
                  <td>{summary.bestStreak}</td>
                </tr>
                <tr>
                  <th>{t('report.tuning')}</th>
                  <td>{tuning(summary.averageOffset)}</td>
                </tr>
              </tbody>
            </table>
            {standing === 'partial' && (
              <p className="standing-note arrives" style={arrive(3)}>
                {t('report.partial')}
              </p>
            )}
            {standing && standing !== 'partial' && <StandingCard standing={standing} />}
            </div>
          </div>

          <div className="report-chart arrives" style={arrive(1)}>
            <SkillCrystal skills={skills} />
          </div>

          <div className="report-lower">
            <ul className="technique-tiles">
              {TECHNIQUES.map((kind, index) => (
                <li key={kind} className={`arrives ${analysis.techniques[kind] > 0 ? 'earned' : 'none'}`} style={{ ...arrive(2 + index * 0.35), ['--place' as string]: index }}>
                  <svg width="28" height="28" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={TECHNIQUE_ART[kind].path} />
                  </svg>
                  <b>
                    <CountUp to={analysis.techniques[kind]} run={roll.done} delay={700 + index * 120} />
                  </b>
                  <span>{t(`technique.${kind}`)}</span>
                </li>
              ))}
            </ul>

            {analysis.sections.length > 1 && (
              <div className="report-sections arrives" style={arrive(4.5)}>
                <div className="sections-label">{t('report.sections')}</div>
                <div className="sections-bars">
                  {analysis.sections.map((share, index) => (
                    <i
                      key={index}
                      style={{ height: `${Math.max(share * 100, 4)}%`, ['--bar' as string]: index }}
                      className={share >= 0.75 ? 'strong' : share >= 0.4 ? '' : 'weak'}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : off && hasVoice ? null : (
        <div className="report-body empty">
          <p className="report-remark">{off ? t('report.scoringOff') : scored ? t('report.noMelody') : t('report.noMic')}</p>
        </div>
      )}

      <footer className="report-actions arrives" style={arrive(6)} onClick={(event) => event.stopPropagation()}>
        {timing && timing.length > 0 && (
          <p className="timing-note">
            {timing.map((change) => (
              <span key={change.kind}>{t(change.kind === 'phone' ? 'report.phoneTimingAdjusted' : 'report.timingAdjusted', { from: change.from, to: change.to })}</span>
            ))}
          </p>
        )}
        <button className="ghost" onClick={onClose}>
          {t('report.backToSongs')}
        </button>
        <button className="secondary" onClick={onAgain}>
          {t('report.again')}
        </button>
        {upNext && remaining != null && (
          <button className="ghost" onClick={() => setHolding(true)}>
            {t('report.wait')}
          </button>
        )}
        {upNext && (
          <button className="primary next-up" onClick={onNext}>
            {/* While counting down, the button fills from the left as time runs out. */}
            {remaining != null && <i key={`${upNext.id}-${swappedAt}`} className="next-fill" style={{ animationDuration: `${AUTO_NEXT_SECONDS}s` }} />}
            <span>
              {remaining != null
                ? t('report.nextIn', { n: remaining, singer: upNext.singer, title: upNext.title })
                : t('report.next', { singer: upNext.singer, title: upNext.title })}
            </span>
          </button>
        )}
      </footer>
    </div>
  )
}
