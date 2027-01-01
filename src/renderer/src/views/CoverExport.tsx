import { planMix, planVoiceOnly, voiceLagSeconds } from '@shared/coverMix'
import { t } from '@shared/i18n'
import { fromDb, loudness, matchVolumes, MUSIC_DB, peakOf, safeMaster, VOICE_DB, type MixVolumes } from '@shared/loudness'
import { exportName, type Performance } from '@shared/performance'
import { formatDuration } from '@shared/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import { channelsOf, decodeBytes, decodeUrl, MixPreview, renderMix, type MixSettings, type MixSources } from '../audio/coverMixer'
import { followOutput } from '../audio/output'
import { PauseIcon, PlayIcon } from '../icons'

interface Props {
  performance: Performance
  /** Called once as the dialog opens, so anything else that is playing can stop. */
  onOpen(): void
  onClose(): void
  onSaved(file: string): void
}

/** Everything the dialog needs once the sounds have been read and measured. */
interface Ready {
  voice: AudioBuffer
  /** The backing music in the key that was sung; null once the song has left the library. */
  music: AudioBuffer | null
  span: { start: number; end: number } | null
  /** The volumes that make this cover sound most like the original recording. */
  matched: MixVolumes
  voicePeak: number
  musicPeak: number
}

/** How far the voice can be moved by hand, in milliseconds either way. */
const NUDGE_MS = 250
const signed = (value: number, unit: string): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)} ${unit}`
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Save a cover to a file: the voice alone, or the voice with the song's
 * backing music, at volumes that can be adjusted while listening.
 *
 * The volumes start where the cover sounds most like the original recording.
 * That is worked out from the song itself: how loud the original singer's
 * voice is against the music, and how loud this recording is.
 */
export function CoverExport({ performance, onOpen, onClose, onSaved }: Props) {
  const cover = performance.cover
  const [ready, setReady] = useState<Ready | null>(null)
  const [failed, setFailed] = useState(false)
  const [withMusic, setWithMusic] = useState(true)
  const [voiceDb, setVoiceDb] = useState(0)
  const [musicDb, setMusicDb] = useState(0)
  const [nudge, setNudge] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [saving, setSaving] = useState(false)
  const context = useRef<AudioContext | null>(null)
  const preview = useRef<MixPreview | null>(null)
  const line = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)

  // Read the sounds and measure them, once.
  useEffect(() => {
    if (!cover) return
    onOpen()
    let cancelled = false
    const audio = new AudioContext()
    context.current = audio
    const unfollow = followOutput(audio)
    const load = async () => {
      const bytes = await window.utabako.coverAudio(performance.id)
      if (!bytes) throw new Error('The recording is missing.')
      const voice = await decodeBytes(audio, bytes)
      const source = await window.utabako.coverMusic(performance.id).catch(() => null)
      const music = source ? await decodeUrl(audio, source.backing) : null
      const span = source?.span ?? null
      await pause() // let "getting ready" be drawn before the measuring, which holds the window for a moment
      const coverLoudness = loudness(channelsOf(voice), voice.sampleRate)
      const musicLoudness = music ? loudness(channelsOf(music), music.sampleRate, span?.start, span?.end) : null
      await pause()
      // The original singer's voice is only needed for its loudness, and is let go straight after.
      const original = source?.vocals ? await decodeUrl(audio, source.vocals).catch(() => null) : null
      const originalLoudness = original ? loudness(channelsOf(original), original.sampleRate, span?.start, span?.end) : null
      if (cancelled) return
      const matched = matchVolumes({ cover: coverLoudness, originalVocals: originalLoudness, music: musicLoudness })
      setVoiceDb(matched.voiceDb)
      setMusicDb(matched.musicDb)
      setWithMusic(music != null)
      setReady({ voice, music, span, matched, voicePeak: peakOf(channelsOf(voice)), musicPeak: music ? peakOf(channelsOf(music)) : 0 })
    }
    load().catch((reason: unknown) => {
      console.error('Could not prepare the cover:', reason)
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      preview.current?.close()
      preview.current = null
      unfollow()
      void audio.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [performance.id])

  // What is heard and what is saved: the same sounds, layout and volumes.
  const mix = useMemo((): { sources: MixSources; settings: MixSettings } | null => {
    if (!ready || !cover) return null
    const music = withMusic ? ready.music : null
    const voice = fromDb(voiceDb)
    const musicGain = music ? fromDb(musicDb) : 0
    const lag = voiceLagSeconds({ micDelayMs: performance.micDelayMs, outputLatencyMs: cover.outputLatencyMs, sampleRate: cover.sampleRate, learnedFromSinging: cover.delayLearned }) - nudge / 1000
    const plan = music ? planMix({ songStart: cover.songStart, seconds: ready.voice.duration }, lag, { seconds: music.duration, span: ready.span }) : planVoiceOnly({ seconds: ready.voice.duration })
    const master = safeMaster([{ peak: ready.voicePeak, gain: voice }, ...(music ? [{ peak: ready.musicPeak, gain: musicGain }] : [])])
    return { sources: { voice: ready.voice, music }, settings: { plan, voice, music: musicGain, master } }
  }, [ready, cover, withMusic, voiceDb, musicDb, nudge, performance.micDelayMs])

  // Keep the preview in step with the controls while it plays.
  useEffect(() => {
    if (!mix || !context.current) return
    if (preview.current) return preview.current.update(mix.settings, mix.sources)
    const made = new MixPreview(context.current, mix.sources, mix.settings)
    made.onEnded = () => setPlaying(false)
    preview.current = made
  }, [mix])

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

  const save = async () => {
    if (!mix) return
    preview.current?.pause()
    setPlaying(false)
    setSaving(true)
    try {
      const wav = await renderMix(mix.sources, mix.settings)
      const outcome = await window.utabako.exportCover(wav, exportName(performance, mix.sources.music != null), t('export.title'))
      if (outcome.status === 'saved') return onSaved(outcome.file)
    } catch (reason) {
      console.error('Could not save the cover:', reason)
      setFailed(true)
    }
    setSaving(false)
  }

  const atMatch = ready != null && voiceDb === ready.matched.voiceDb && musicDb === ready.matched.musicDb && nudge === 0
  return (
    <div className="scrim" onClick={saving ? undefined : onClose}>
      <div className="dialog cover-export" role="dialog" aria-label={t('export.title')} onClick={(event) => event.stopPropagation()}>
        <h2>{t('export.title')}</h2>
        <p className="dialog-text">
          <b>{performance.title}</b> · {performance.singer}
        </p>

        {failed ? (
          <p className="dialog-text">{t('export.failed')}</p>
        ) : !ready ? (
          <p className="dialog-text cover-wait" role="status">
            <span className="spinner" />
            {t('export.preparing')}
          </p>
        ) : (
          <>
            <div className="cover-seg wide" role="group" aria-label={t('export.title')}>
              <button aria-pressed={withMusic} disabled={!ready.music} onClick={() => setWithMusic(true)}>
                {t('export.withMusic')}
              </button>
              <button aria-pressed={!withMusic} onClick={() => setWithMusic(false)}>
                {t('export.voiceOnly')}
              </button>
            </div>
            {!ready.music && <p className="hint">{t('export.songGone')}</p>}
            {cover?.polished && <p className="hint">{t('export.polished')}</p>}

            <section className="dialog-section cover-levels">
              <label>
                <span>{t('export.voice')}</span>
                <input type="range" min={VOICE_DB.min} max={VOICE_DB.max} step="0.5" value={voiceDb} onChange={(event) => setVoiceDb(Number(event.target.value))} />
                <output>{signed(voiceDb, 'dB')}</output>
              </label>
              <label data-off={!withMusic || undefined}>
                <span>{t('export.music')}</span>
                <input type="range" min={MUSIC_DB.min} max={MUSIC_DB.max} step="0.5" value={musicDb} disabled={!withMusic} onChange={(event) => setMusicDb(Number(event.target.value))} />
                <output>{signed(musicDb, 'dB')}</output>
              </label>
              <label data-off={!withMusic || undefined} title={t('export.timingHint')}>
                <span>{t('export.timing')}</span>
                <input type="range" min={-NUDGE_MS} max={NUDGE_MS} step="5" value={nudge} disabled={!withMusic} onChange={(event) => setNudge(Number(event.target.value))} />
                <output>{signed(nudge, 'ms')}</output>
              </label>
              <p className="hint">
                {t(ready.music ? (ready.matched.from === 'song' ? 'export.matched' : 'export.usual') : 'export.voiceOnlyHint')}
                <button
                  className="ghost"
                  disabled={atMatch}
                  onClick={() => {
                    setVoiceDb(ready.matched.voiceDb)
                    setMusicDb(ready.matched.musicDb)
                    setNudge(0)
                  }}
                >
                  {t('export.reset')}
                </button>
              </p>
            </section>

            <div className="cover-listen">
              <button className="icon round" onClick={listen} aria-label={t(playing ? 'history.pause' : 'export.listen')} title={t(playing ? 'history.pause' : 'export.listen')}>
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
          <button className="ghost" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={!mix || saving || failed} onClick={() => void save()}>
            {t(saving ? 'export.saving' : 'history.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
