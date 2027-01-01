import { useEffect, useState } from 'react'
import { SkipIcon } from '../components/Icon'
import { clock, signed } from '../lib/format'
import { isLive, KEY_STEPS, keyDot, litBars, songPosition, stepsToOriginal } from '../lib/sound'
import { useRemote } from '../remote'

const BARS = Array.from({ length: 10 }, (_, index) => index)

/**
 * The Sound screen: what is playing and where it has got to, the two
 * volumes, and the key. Everything here acts on the song playing now.
 */
export function Sound() {
  const { state, heardAt, t, control } = useRemote()
  const { stage, nowPlaying: now } = state
  const playing = isLive(stage)
  const key = stage.key ?? 0

  // Move the position line on. The phone counts the seconds itself between reports from the computer.
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 250)
    return () => clearInterval(timer)
  }, [])
  const length = stage.duration || 0
  const at = songPosition(stage, (performance.now() - heardAt) / 1000)

  return (
    <div className="sound-page" data-live={String(playing)}>
      {/* What is playing, where it has got to, and ten seconds back or forward. */}
      <div className="level now-level">
        <div className="now-song">
          <b className="now-title">{playing && now ? now.title : t('nothingOn')}</b>
          <span className="now-singer">{playing && now ? now.singer : ''}</span>
        </div>
        <div className="pos-row">
          <button className="key skip" aria-label={`${t('position')} −10 s`} disabled={!playing} onClick={() => control('seekBack')}>
            <SkipIcon back />
          </button>
          <div className="pos">
            <div className="pos-line">
              <i style={{ width: `${length ? (at / length) * 100 : 0}%` }} />
            </div>
            <div className="pos-times">
              <span>{playing && length ? clock(at) || '0:00' : ''}</span>
              <span>{playing && length ? clock(length) : ''}</span>
            </div>
          </div>
          <button className="key skip" aria-label={`${t('position')} +10 s`} disabled={!playing} onClick={() => control('seekForward')}>
            <SkipIcon back={false} />
          </button>
        </div>
        {/* Offered only during a long intro or interlude. */}
        <button className="key skip-wait" hidden={!(playing && stage.wait)} onClick={() => control('skipWait')}>
          {stage.wait ? t(stage.wait === 'intro' ? 'skipIntro' : 'skipInterlude') : ''}
        </button>
      </div>

      {/* The two volumes. */}
      {(['music', 'guide'] as const).map((kind) => {
        const lit = litBars(stage[kind])
        return (
          <div className="level" key={kind}>
            <div className="level-head">
              <div className="level-name">{t(kind)}</div>
              <span className="level-value">{lit === 0 ? t('off') : `${lit * 10}%`}</span>
            </div>
            <div className="level-row">
              <button className="key" aria-label={`${t(kind)} −`} disabled={!playing || lit <= 0} onClick={() => control(`${kind}Down`)}>
                −
              </button>
              <div className="meter">
                {BARS.map((bar) => (
                  <i className={bar < lit ? 'on' : undefined} key={bar} />
                ))}
              </div>
              <button className="key" aria-label={`${t(kind)} +`} disabled={!playing || lit >= 10} onClick={() => control(`${kind}Up`)}>
                +
              </button>
            </div>
          </div>
        )
      })}

      {/* Key: one step is one semitone, six either way. The scale shows where it stands. */}
      <div className="level">
        <div className="level-head">
          <div className="level-name">{t('key')}</div>
          {/* Back to the original in one tap: as many steps as it takes. */}
          <button className="reset" hidden={!playing || key === 0} onClick={() => stepsToOriginal(key).forEach(control)}>
            {t('keyOriginal')}
          </button>
          <span className="level-value">{key === 0 ? t('keyOriginal') : signed(key)}</span>
        </div>
        <div className="level-row">
          <button className="key" aria-label={`${t('key')} −1`} disabled={!playing || key <= -6} onClick={() => control('keyDown')}>
            −
          </button>
          <div className="key-scale">
            {KEY_STEPS.map((step) => {
              const { on, between } = keyDot(step, key)
              return <i className={[step === 0 && 'home', on && 'on', between && 'between'].filter(Boolean).join(' ') || undefined} key={step} />
            })}
          </div>
          <button className="key" aria-label={`${t('key')} +1`} disabled={!playing || key >= 6} onClick={() => control('keyUp')}>
            +
          </button>
        </div>
      </div>

      <p className="note">{playing ? t('soundIdle') : t('idleTitle')}</p>
    </div>
  )
}
