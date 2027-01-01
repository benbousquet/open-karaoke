import { Mascot } from '../Mascot'
import { t } from '@shared/i18n'
import { useEffect, useRef, useState } from 'react'
import { hzToMidi, midiName } from '@shared/pitch'
import { DEFAULT_MIC_DELAY_MS, loadMicDelay, measureRoundTrip, saveMicDelay } from '../audio/calibrate'
import { followOutput } from '../audio/output'
import { loadMicDevices, MIC_CHANGED, openMicStream } from '../audio/micDevice'
import { detectPitch, halve } from '../audio/yin'
import { MicPicker } from './MicPicker'

type Status = 'opening' | 'ready' | 'measuring' | 'no-mic'

interface Outcome {
  ok: boolean
  text: string
}

const MAX_DELAY_MS = 500

/**
 * Microphone check and timing.
 *
 * Shows that the microphone is heard (a level meter and the note being
 * sung), measures the delay with beeps, and lets the delay be nudged by hand.
 */
export function MicSetup({ onClose }: { onClose(): void }) {
  const [status, setStatus] = useState<Status>('opening')
  const [delay, setDelay] = useState(loadMicDelay)
  const [beep, setBeep] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  const context = useRef<AudioContext | null>(null)
  const listener = useRef<AnalyserNode | null>(null)
  const meter = useRef<HTMLDivElement>(null)
  const note = useRef<HTMLSpanElement>(null)
  const cancelled = useRef(false)
  // Bumped when another microphone is chosen, which reopens the meter on the new one.
  const [device, setDevice] = useState(0)
  useEffect(() => {
    const changed = () => setDevice((count) => count + 1)
    window.addEventListener(MIC_CHANGED, changed)
    return () => window.removeEventListener(MIC_CHANGED, changed)
  }, [])

  useEffect(() => {
    cancelled.current = false
    let frame = 0
    let stream: MediaStream | null = null
    const audio = new AudioContext({ latencyHint: 'interactive' })
    // The beeps must come out of the speakers the songs will: that is the delay being measured.
    const unfollowOutput = followOutput(audio)
    context.current = audio

    const open = async () => {
      const allowed = await window.utabako.allowMicrophone().catch(() => false)
      if (!allowed) throw new Error('denied')
      stream = await openMicStream(loadMicDevices()[0] ?? '') // the meter listens to the first one ticked
      if (cancelled.current) return
      const source = audio.createMediaStreamSource(stream)
      const live = audio.createAnalyser()
      live.fftSize = 4096
      const measuring = audio.createAnalyser()
      source.connect(live)
      source.connect(measuring)
      listener.current = measuring
      setStatus('ready')

      const raw = new Float32Array(4096)
      const half = new Float32Array(2048)
      const tick = () => {
        frame = requestAnimationFrame(tick)
        live.getFloatTimeDomainData(raw)
        let peak = 0
        for (let i = raw.length - 1024; i < raw.length; i++) peak = Math.max(peak, Math.abs(raw[i]))
        if (meter.current) meter.current.style.transform = `scaleX(${Math.min(1, peak * 3)})`
        const reading = detectPitch(halve(raw, half), audio.sampleRate / 2)
        if (note.current) note.current.textContent = reading && reading.clarity > 0.8 ? midiName(hzToMidi(reading.hz)) : '–'
      }
      tick()
    }
    open().catch(() => !cancelled.current && setStatus('no-mic'))

    return () => {
      cancelled.current = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach((track) => track.stop())
      unfollowOutput()
      void audio.close()
    }
  }, [device])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const change = (ms: number) => {
    const clamped = Math.min(Math.max(Math.round(ms / 5) * 5, 0), MAX_DELAY_MS)
    setDelay(clamped)
    saveMicDelay(clamped)
  }

  const measure = async () => {
    const audio = context.current
    const analyser = listener.current
    if (!audio || !analyser) return
    setStatus('measuring')
    setOutcome(null)
    await audio.resume()
    const result = await measureRoundTrip(audio, analyser, (index) => setBeep(index + 1), () => cancelled.current)
    if (cancelled.current) return
    setStatus('ready')
    setBeep(0)
    if (!result) {
      setOutcome({
        ok: false,
        text: t('mic.notHeard'),
      })
      return
    }
    // The stage already allows for the delay the system reports for its own
    // output; the setting covers whatever is left of the round trip.
    const remaining = result.roundTripMs - (audio.outputLatency || 0) * 1000
    change(remaining)
    setOutcome({ ok: true, text: t('mic.measured', { ms: Math.round(result.roundTripMs), n: result.heard }) })
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog mic-setup" role="dialog" aria-label={t('mic.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('mic.title')}</h2>

        {status === 'no-mic' ? (
          <>
            <Mascot pose="unplugged" size={96} className="dialog-mascot" />
            <p className="dialog-text">{t('mic.denied')}</p>
          </>
        ) : (
          <>
            <MicPicker />
            <div className="mic-live">
              <div className="mic-level" aria-label="Microphone level">
                <div ref={meter} />
              </div>
              <div className="mic-note">
                <span ref={note}>–</span>
                <small>{status === 'opening' ? t('mic.opening') : t('mic.singNote')}</small>
              </div>
            </div>

            <section className="dialog-section">
              <h3>{t('mic.delay')}</h3>
              <p className="dialog-text">{t('mic.delayText')}</p>
              <div className="delay-row">
                <input
                  type="range"
                  min="0"
                  max={MAX_DELAY_MS}
                  step="5"
                  value={delay}
                  aria-label="Microphone delay in milliseconds"
                  onChange={(event) => change(Number(event.target.value))}
                />
                <output>
                  {delay}
                  <small>ms</small>
                </output>
              </div>
              <div className="delay-actions">
                <button className="secondary" disabled={status !== 'ready'} onClick={() => void measure()}>
                  {status === 'measuring' ? t('mic.listening', { n: beep }) : t('mic.measure')}
                </button>
                <button className="ghost" disabled={delay === DEFAULT_MIC_DELAY_MS} onClick={() => change(DEFAULT_MIC_DELAY_MS)}>
                  {t('mic.reset', { ms: DEFAULT_MIC_DELAY_MS })}
                </button>
              </div>
              {outcome && <p className={outcome.ok ? 'outcome ok' : 'outcome'}>{outcome.text}</p>}
              <p className="hint">{t('mic.hint')}</p>
            </section>
          </>
        )}

        <div className="dialog-actions">
          <button className="primary" onClick={onClose}>
            {t('common.done')}
          </button>
        </div>
      </div>
    </div>
  )
}
