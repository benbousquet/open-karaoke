import { t, type TextKey } from '@shared/i18n'
import { midiName } from '@shared/pitch'
import { describeTone, PITCH_EDGES, voiceNotes, type VoiceReport } from '@shared/voice'
import { StarIcon } from '../icons'

/** The drawing's own units; it stretches to whatever room the card has. */
const CURVE_WIDTH = 600
const CURVE_HEIGHT = 100
/** Room kept clear above the tallest point and below the softest. */
const CURVE_TOP = 24
const CURVE_BOTTOM = 4

/** Loudness through the song as a filled curve, like a drift of snow. Gaps are where nothing was sung. */
function VolumeCurve({ curve }: { curve: (number | null)[] }) {
  const step = CURVE_WIDTH / curve.length
  // Smoothing takes the top off the peaks, so the tallest point is stretched back up to the top.
  const tallest = Math.max(...curve.map((value) => value ?? 0), 0.01)
  const y = (value: number) => CURVE_HEIGHT - CURVE_BOTTOM - (value / tallest) * (CURVE_HEIGHT - CURVE_TOP - CURVE_BOTTOM)
  const peak = curve.indexOf(tallest)

  // Each run of sung points becomes its own line and its own filled shape.
  const runs: { from: number; values: number[] }[] = []
  curve.forEach((value, index) => {
    if (value == null) return
    const run = runs[runs.length - 1]
    if (run && run.from + run.values.length === index) run.values.push(value)
    else runs.push({ from: index, values: [value] })
  })

  return (
    <div className="volume-plot">
      <span className="plot-high">{t('voice.loud')}</span>
      <span className="plot-low">{t('voice.soft')}</span>
      <div className="plot-area">
        <svg viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={t('voice.volumeChart')}>
          <defs>
            <linearGradient id="volume-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#bfe4ff" stopOpacity="0.5" />
              <stop offset="1" stopColor="#5aa3f0" stopOpacity="0.04" />
            </linearGradient>
          </defs>
          {[1 / 3, 2 / 3, 1].map((line) => (
            <line key={line} x1="0" x2={CURVE_WIDTH} y1={y(line * tallest)} y2={y(line * tallest)} className="curve-grid" />
          ))}
          {runs.map((run) => {
            const points = run.values.map((value, offset) => [(run.from + offset + 0.5) * step, y(value)] as const)
            const first = points[0]
            const last = points[points.length - 1]
            // A lone point still needs some width to be seen.
            const left = points.length > 1 ? first[0] : first[0] - step / 2
            const right = points.length > 1 ? last[0] : last[0] + step / 2
            // Curved through the midpoints between neighbours, so there are no corners.
            let line = `${left.toFixed(1)},${first[1].toFixed(1)}`
            for (let index = 1; index < points.length - 1; index++) {
              const [px, py] = points[index]
              const [nx, ny] = points[index + 1]
              line += ` Q${px.toFixed(1)},${py.toFixed(1)} ${((px + nx) / 2).toFixed(1)},${((py + ny) / 2).toFixed(1)}`
            }
            line += ` L${right.toFixed(1)},${last[1].toFixed(1)}`
            return (
              <g key={run.from}>
                <path d={`M${line} L${right},${CURVE_HEIGHT} L${left},${CURVE_HEIGHT} Z`} fill="url(#volume-fill)" />
                <path d={`M${line}`} className="curve-line" />
              </g>
            )
          })}
        </svg>
        {/* The loudest moment gets a star. It sits outside the drawing so that it is not stretched with it. */}
        {peak >= 0 && (
          <i
            className={`plot-peak ${(peak + 0.5) / curve.length > 0.9 ? 'left' : ''}`}
            style={{ left: `${((peak + 0.5) / curve.length) * 100}%`, top: `${(y(tallest) / CURVE_HEIGHT) * 100}%` }}
          >
            <StarIcon />
            <span>{t('voice.loudest')}</span>
          </i>
        )}
      </div>
    </div>
  )
}

/** One quality of the tone, as a place between two opposites. The nearer word is lit. */
function Scale({ low, high, value, order }: { low: TextKey; high: TextKey; value: number; order: number }) {
  const side = value < 0.4 ? 'low' : value > 0.6 ? 'high' : 'middle'
  return (
    <div className={`tone-scale ${side}`} style={{ ['--at' as string]: value, ['--order' as string]: order }}>
      <span>{t(low)}</span>
      <span>{t(high)}</span>
      <div className="tone-track" role="img" aria-label={`${t(low)} – ${t(high)}: ${Math.round(value * 100)}%`}>
        <i>
          <StarIcon />
        </i>
      </div>
    </div>
  )
}

const cents = (value: number) => (Math.abs(value) < 5 ? t('voice.centsOn') : t(value > 0 ? 'voice.centsSharp' : 'voice.centsFlat', { n: Math.round(Math.abs(value)) }))

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** A card's name with, beside it, the one figure to take from the card. */
function Head({ name, figure, unit }: { name: string; figure?: string; unit?: string }) {
  return (
    <header className="voice-head">
      <h3>{name}</h3>
      {figure && (
        <p>
          {unit && <span>{unit}</span>}
          <b>{figure}</b>
        </p>
      )}
    </header>
  )
}

/**
 * The second page of the results: what the voice itself was doing.
 * Volume and pitch get the wide cards, since they have charts to show; beside
 * them are the tone and the few things worth taking away.
 */
export function VoicePanel({ voice }: { voice: VoiceReport }) {
  const { volume, tone, pitch, timing } = voice
  const notes = voiceNotes(voice)
  const tallest = pitch ? Math.max(...pitch.spread, 0.01) : 1
  const words = tone ? describeTone(tone) : null
  const middle = PITCH_EDGES.length / 2
  // Sung through phones only: no sound reached the computer, so there is pitch and nothing else.
  const pitchOnly = !volume && !tone
  // Where the average sits along the chart, whose columns are 20 cents wide.
  const columns = PITCH_EDGES.length + 1
  const averageAt = pitch ? Math.min(Math.max((pitch.cents + columns * 10) / (columns * 20), 0.02), 0.98) : 0.5

  return (
    <div className={`voice ${pitchOnly ? 'pitch-only' : ''}`}>
      {!pitchOnly && (
        <section className="voice-card volume-card">
          {volume ? (
            <>
              <Head name={t('voice.volume')} figure={t('voice.db', { n: Math.round(volume.range) })} unit={t('voice.softLoud')} />
              <div className="volume-chart">
                <VolumeCurve curve={volume.curve} />
                <div className="chart-ends">
                  <span>{t('voice.songStart')}</span>
                  <span>{t('voice.songEnd')}</span>
                </div>
              </div>
              <dl className="voice-facts across">
                <Fact name={t('report.dynamics')}>
                  {Math.round(volume.dynamics)}
                  <span className="meter" style={{ ['--at' as string]: volume.dynamics / 100 }} />
                </Fact>
                {volume.highLift != null && (
                  <Fact name={t('voice.highNotes')}>
                    {Math.abs(volume.highLift) < 1.5 ? t('voice.sameLevel') : t(volume.highLift > 0 ? 'voice.louder' : 'voice.quieter', { n: Math.round(Math.abs(volume.highLift)) })}
                  </Fact>
                )}
                {volume.fade != null && (
                  <Fact name={t('voice.longNotes')}>{Math.abs(volume.fade) < 2 ? t('voice.steady') : t(volume.fade < 0 ? 'voice.fade' : 'voice.swell', { n: Math.round(Math.abs(volume.fade)) })}</Fact>
                )}
                <Fact name={t('voice.signal')}>
                  <span className={`signal ${volume.level}`}>{t(`voice.signal.${volume.level}`)}</span>
                </Fact>
              </dl>
            </>
          ) : (
            <>
              <Head name={t('voice.volume')} />
              <p className="voice-none">{t('voice.needsMic')}</p>
            </>
          )}
        </section>
      )}

      {!pitchOnly && (
        <section className="voice-card tone-card">
          <Head name={t('voice.tone')} />
          {tone && words ? (
            <>
              <div className="tone-name">{t('voice.toneIs', { colour: t(`voice.colour.${words.colour}`), texture: t(`voice.texture.${words.texture}`) })}</div>
              <div className="tone-scales">
                <Scale low="voice.warm" high="voice.bright" value={tone.brightness} order={0} />
                <Scale low="voice.airy" high="voice.clear" value={tone.clarity} order={1} />
                <Scale low="voice.mellow" high="voice.ringing" value={tone.ring} order={2} />
              </div>
              <p className="voice-foot">{t('voice.toneFoot')}</p>
            </>
          ) : (
            <p className="voice-none">{t('voice.needsMic')}</p>
          )}
        </section>
      )}

      <section className="voice-card pitch-card">
        {pitch ? (
          <>
            <Head name={t('voice.pitch')} figure={cents(pitch.cents)} unit={t('voice.average')} />
            <div className="pitch-body">
              <div className="pitch-chart">
                <div className="pitch-spread" role="img" aria-label={t('voice.pitchChart')}>
                  {pitch.spread.map((share, index) => (
                    <i key={index} className={index === middle ? 'on' : Math.abs(index - middle) === 1 ? 'near' : ''} style={{ height: `${Math.max((share / tallest) * 100, 2)}%`, ['--bar' as string]: index }} />
                  ))}
                  <b className="pitch-average" style={{ left: `${averageAt * 100}%` }}>
                    <span>{t('voice.averageMark')}</span>
                  </b>
                </div>
                <div className="chart-ends three">
                  <span>{t('voice.flatSide')}</span>
                  <span>{t('voice.onNote')}</span>
                  <span>{t('voice.sharpSide')}</span>
                </div>
              </div>
              <div className="pitch-side">
                <dl className="voice-facts">
                  <Fact name={t('voice.inTune')}>{t('voice.percent', { n: Math.round(pitch.inTune * 100) })}</Fact>
                  {pitch.highCents != null && <Fact name={t('voice.highNotes')}>{cents(pitch.highCents)}</Fact>}
                  {pitch.lowCents != null && <Fact name={t('voice.lowNotes')}>{cents(pitch.lowCents)}</Fact>}
                  {pitch.highest > 0 && <Fact name={t('voice.range')}>{pitch.lowest === pitch.highest ? midiName(pitch.lowest) : `${midiName(pitch.lowest)} – ${midiName(pitch.highest)}`}</Fact>}
                  {timing && <Fact name={t('voice.entry')}>{timing.lagMs < 60 ? t('voice.entryOn') : t('voice.entryLate', { n: Math.round(timing.lagMs / 10) * 10 })}</Fact>}
                </dl>
                <p className="voice-foot">{t('voice.centsFoot')}</p>
              </div>
            </div>
          </>
        ) : (
          <>
            <Head name={t('voice.pitch')} />
            <p className="voice-none">{t('voice.tooLittle')}</p>
          </>
        )}
      </section>

      {notes.length > 0 && (
        <section className="voice-notes">
          <h3>{t('voice.notes')}</h3>
          <ul>
            {notes.map((note, index) => (
              <li key={note.kind} className={note.tone} style={{ ['--order' as string]: index }}>
                <span aria-hidden="true">{note.tone === 'good' ? <StarIcon /> : '→'}</span>
                <p>{t(`voice.note.${note.kind}`, { n: note.n ?? 0 })}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pitchOnly && <p className="voice-strip">{t('voice.needsMic')}</p>}
    </div>
  )
}
