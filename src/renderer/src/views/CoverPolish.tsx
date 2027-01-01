import { planVoiceOnly } from '@shared/coverMix'
import { t } from '@shared/i18n'
import { peakOf } from '@shared/loudness'
import type { Performance } from '@shared/performance'
import { cleanPolish, DEFAULT_POLISH, POLISH_PRESET_NAMES, POLISH_PRESETS, POLISH_SPACES, presetOf, type PolishSettings } from '@shared/polish'
import { formatDuration } from '@shared/types'
import { encodeWav } from '@shared/wav'
import { useEffect, useRef, useState } from 'react'
import { decodeBytes, MixPreview } from '../audio/coverMixer'
import { followOutput } from '../audio/output'
import { Polisher } from '../audio/polisher'
import { PauseIcon, PlayIcon } from '../icons'

interface Props {
  performance: Performance
  /** Called once as the dialog opens, so anything else that is playing can stop. */
  onOpen(): void
  onClose(): void
  /** A polish was kept or undone: the history as it now is, and what to tell the user. */
  onChanged(history: Performance[], notice: string): void
}

/** The recording, read and ready. */
interface Ready {
  original: AudioBuffer
  /** How much the original is turned up when played, so a quiet recording can be heard (as in the History list). */
  originalGain: number
}

type Amount = 'denoise' | 'deEss' | 'compress' | 'reverb' | 'echo'
const AMOUNTS: Amount[] = ['denoise', 'deEss', 'compress', 'reverb', 'echo']
/** How long after the last change to a control the polish is made again, in milliseconds. */
const SETTLE_MS = 220

/**
 * Polish a cover: take the noise out, shape the voice, add a room, and keep
 * the result beside the recording. The recording itself is never changed, and
 * "back to the original" is always there.
 *
 * Every change to a control makes the polished voice again, and what plays is
 * that very sound: what is heard here is what is kept.
 */
export function CoverPolish({ performance, onOpen, onClose, onChanged }: Props) {
  const cover = performance.cover
  const [ready, setReady] = useState<Ready | null>(null)
  const [failed, setFailed] = useState(false)
  const [settings, setSettings] = useState<PolishSettings>(() => cleanPolish(cover?.polished?.settings ?? DEFAULT_POLISH))
  const [polished, setPolished] = useState<AudioBuffer | null>(null)
  const [working, setWorking] = useState(true)
  const [hearing, setHearing] = useState<'polished' | 'original'>('polished')
  const [playing, setPlaying] = useState(false)
  const [saving, setSaving] = useState(false)
  const context = useRef<AudioContext | null>(null)
  const polisher = useRef<Polisher | null>(null)
  const preview = useRef<MixPreview | null>(null)
  /** The polished sound as plain samples, and the settings it was made with: what "keep" writes. */
  const made = useRef<{ channels: Float32Array[]; settings: PolishSettings } | null>(null)
  const line = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)

  // Read the recording, once. Always the recording as it was made, never an earlier polish.
  useEffect(() => {
    if (!cover) return
    onOpen()
    let cancelled = false
    // At the recording's own rate, so the polished copy has exactly as many samples as the recording.
    const audio = new AudioContext({ sampleRate: cover.sampleRate })
    context.current = audio
    const unfollow = followOutput(audio)
    const load = async () => {
      const bytes = await window.utabako.coverAudio(performance.id, 'original')
      if (!bytes) throw new Error('The recording is missing.')
      const original = await decodeBytes(audio, bytes)
      if (cancelled) return
      const samples = original.getChannelData(0)
      polisher.current = new Polisher(samples, original.sampleRate)
      const peak = peakOf([samples])
      setReady({ original, originalGain: peak > 0 ? Math.min(10, 0.9 / peak) : 1 })
    }
    load().catch((reason: unknown) => {
      console.error('Could not read the cover:', reason)
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      preview.current?.close()
      preview.current = null
      polisher.current?.close()
      polisher.current = null
      unfollow()
      void audio.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [performance.id])

  // Make the polished voice again a moment after the controls stop moving. Only the newest asking counts.
  const asked = useRef(0)
  useEffect(() => {
    if (!ready) return
    const mine = ++asked.current
    setWorking(true)
    const timer = setTimeout(async () => {
      const current = polisher.current
      const audio = context.current
      if (!current || !audio) return
      try {
        const channels = await current.render(settings)
        if (mine !== asked.current) return
        const buffer = audio.createBuffer(channels.length, channels[0].length, audio.sampleRate)
        channels.forEach((samples, channel) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
        made.current = { channels, settings }
        setPolished(buffer)
        setWorking(false)
      } catch (reason) {
        if (mine !== asked.current || !polisher.current) return
        console.error('Could not polish the cover:', reason)
        setFailed(true)
      }
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [ready, settings])

  // What plays: the polished voice or the recording, from the same place when switching between them.
  useEffect(() => {
    if (!ready || !polished || !context.current) return
    const voice = hearing === 'polished' ? polished : ready.original
    const mix = { plan: planVoiceOnly({ seconds: voice.duration }), voice: hearing === 'polished' ? 1 : ready.originalGain, music: 0, master: 1 }
    if (preview.current) return preview.current.update(mix, { voice, music: null })
    const player = new MixPreview(context.current, { voice, music: null }, mix)
    player.onEnded = () => setPlaying(false)
    preview.current = player
  }, [ready, polished, hearing])

  // The line and the clock follow the preview.
  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const current = preview.current
      if (!current) return
      if (line.current) line.current.style.transform = `scaleX(${current.length > 0 ? current.position / current.length : 0})`
      if (clock.current) clock.current.textContent = `${formatDuration(current.position)} / ${formatDuration(current.length)}`
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  const listen = () => {
    const current = preview.current
    if (!current) return
    if (current.playing) current.pause()
    else current.play()
    setPlaying(current.playing)
  }

  const stopListening = () => {
    preview.current?.pause()
    setPlaying(false)
  }

  const keep = async () => {
    const result = made.current
    if (!result || working) return
    stopListening()
    setSaving(true)
    try {
      const history = await window.utabako.polishCover(performance.id, encodeWav(result.channels, cover!.sampleRate), result.settings)
      return onChanged(history, t('polish.kept'))
    } catch (reason) {
      console.error('Could not keep the polished cover:', reason)
      setFailed(true)
    }
    setSaving(false)
  }

  const revert = async () => {
    stopListening()
    setSaving(true)
    try {
      return onChanged(await window.utabako.unpolishCover(performance.id), t('polish.reverted'))
    } catch (reason) {
      console.error('Could not go back to the original:', reason)
      setFailed(true)
    }
    setSaving(false)
  }

  const change = (part: Partial<PolishSettings>) => setSettings((now) => cleanPolish({ ...now, ...part }))
  const preset = presetOf(settings)
  const percent = (value: number) => `${Math.round(value * 100)}%`
  return (
    <div className="scrim" onClick={saving ? undefined : onClose}>
      <div className="dialog cover-export cover-polish" role="dialog" aria-label={t('polish.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('polish.title')}</h2>
        <p className="dialog-text">
          <b>{performance.title}</b> · {performance.singer}
        </p>

        {failed ? (
          <p className="dialog-text">{t('polish.failed')}</p>
        ) : !ready ? (
          <p className="dialog-text cover-wait" role="status">
            <span className="spinner" />
            {t('export.preparing')}
          </p>
        ) : (
          <>
            <p className="hint polish-intro">{t('polish.intro')}</p>
            <div className="cover-seg wide" role="group" aria-label={t('polish.title')}>
              {POLISH_PRESET_NAMES.map((name) => (
                <button key={name} aria-pressed={preset === name} onClick={() => setSettings(cleanPolish(POLISH_PRESETS[name]))}>
                  {t(`polish.preset.${name}`)}
                </button>
              ))}
            </div>

            <section className="dialog-section cover-levels polish-levels">
              {AMOUNTS.slice(0, 1).map((key) => (
                <label key={key} title={t('polish.denoiseHint')}>
                  <span>{t(`polish.${key}`)}</span>
                  <input type="range" min="0" max="1" step="0.05" value={settings[key]} onChange={(event) => change({ [key]: Number(event.target.value) })} />
                  <output>{percent(settings[key])}</output>
                </label>
              ))}
              {AMOUNTS.slice(1, 3).map((key) => (
                <label key={key}>
                  <span>{t(`polish.${key}`)}</span>
                  <input type="range" min="0" max="1" step="0.05" value={settings[key]} onChange={(event) => change({ [key]: Number(event.target.value) })} />
                  <output>{percent(settings[key])}</output>
                </label>
              ))}
              <label>
                <span>{t('polish.tone')}</span>
                <input type="range" min="-1" max="1" step="0.1" value={settings.tone} onChange={(event) => change({ tone: Number(event.target.value) })} />
                <output>{t(settings.tone > 0 ? 'polish.tone.bright' : settings.tone < 0 ? 'polish.tone.warm' : 'polish.tone.even')}</output>
              </label>
            </section>

            <section className="dialog-section cover-levels polish-levels">
              <div className="polish-space">
                <span>{t('polish.space')}</span>
                <div className="cover-seg" role="group" aria-label={t('polish.space')}>
                  {POLISH_SPACES.map((space) => (
                    <button key={space} aria-pressed={settings.space === space} onClick={() => change({ space })}>
                      {t(`polish.space.${space}`)}
                    </button>
                  ))}
                </div>
              </div>
              <label data-off={settings.space === 'none' || undefined}>
                <span>{t('polish.reverb')}</span>
                <input type="range" min="0" max="1" step="0.05" value={settings.reverb} disabled={settings.space === 'none'} onChange={(event) => change({ reverb: Number(event.target.value) })} />
                <output>{percent(settings.reverb)}</output>
              </label>
              <label>
                <span>{t('polish.echo')}</span>
                <input type="range" min="0" max="1" step="0.05" value={settings.echo} onChange={(event) => change({ echo: Number(event.target.value) })} />
                <output>{percent(settings.echo)}</output>
              </label>
            </section>
            <label className="polish-check">
              <input type="checkbox" checked={settings.normalise} onChange={(event) => change({ normalise: event.target.checked })} />
              <span>{t('polish.normalise')}</span>
            </label>

            <div className="polish-hear">
              <div className="cover-seg" role="group" aria-label={t('export.listen')}>
                <button aria-pressed={hearing === 'polished'} onClick={() => setHearing('polished')}>
                  {t('polish.polished')}
                </button>
                <button aria-pressed={hearing === 'original'} onClick={() => setHearing('original')}>
                  {t('polish.original')}
                </button>
              </div>
              <span className="polish-working" role="status" data-on={working || undefined}>
                <span className="spinner" />
                {t('polish.working')}
              </span>
            </div>
            <div className="cover-listen">
              <button className="icon round" disabled={!polished} onClick={listen} aria-label={t(playing ? 'history.pause' : 'export.listen')} title={t(playing ? 'history.pause' : 'export.listen')}>
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <div
                className="cover-listen-track"
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect()
                  const current = preview.current
                  if (current) current.seek(((event.clientX - box.left) / box.width) * current.length)
                }}
              >
                <div ref={line} />
              </div>
              <span ref={clock} />
            </div>
          </>
        )}

        <div className="dialog-actions">
          {cover?.polished && (
            <button className="ghost polish-revert" disabled={saving} onClick={() => void revert()}>
              {t('polish.revert')}
            </button>
          )}
          <button className="ghost" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={!polished || working || saving || failed} onClick={() => void keep()}>
            {t(saving ? 'export.saving' : 'polish.keep')}
          </button>
        </div>
      </div>
    </div>
  )
}
