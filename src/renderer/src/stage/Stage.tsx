import { t } from '@shared/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PerformanceAnalyzer, type Analysis } from '@shared/analysis'
import { FULL_RUN_SHARE, type ScoreEntry, type Standing } from '@shared/scoreboard'
import { AUTO_DELAY_KEY, DelayFinder, MAX_PHONE_DELAY_MS, nextDelay, type TimingChange } from '@shared/autoDelay'
import { judgeFrame, pitchHint, ScoreKeeper, type PitchHint, type ScoreSummary, type ScoringChoice, type ScoringMode } from '@shared/scoring'
import { TECHNIQUE_ART } from '@shared/techniqueArt'
import { TECHNIQUES, type Technique } from '@shared/techniques'
import { VoiceProfile, type VoiceReport, type VoiceSound } from '@shared/voice'
import { formatDuration, MAX_KEY_SHIFT, type LoadedSong, type QueueItem } from '@shared/types'
import { Microphone } from '../audio/mic'
import { loadMicDelay, saveMicDelay } from '../audio/calibrate'
import { loadMicDevices, MIC_CHANGED } from '../audio/micDevice'
import { DEFAULT_PHONE_MIC_DELAY_MS, PHONE_MIC_DELAY_KEY, PhoneMic } from '../audio/phoneMic'
import { SongPlayer } from '../audio/player'
import { MicIcon, StarIcon } from '../icons'
import { LyricsView, type LyricsHandle } from './LyricsView'
import { PitchLane, type TrailPoint } from './PitchLane'
import { ScoreReport } from './ScoreReport'
import { StageStars } from './StageStars'

type Phase = 'loading' | 'playing' | 'paused' | 'results' | 'error'

interface Props {
  song: LoadedSong
  singer: string
  queue: QueueItem[]
  /** The queue entry being sung, and the key its singer chose for it. */
  entryId: string | null
  startKey: number
  /** The song's top score so far: the one to beat. */
  best: ScoreEntry | null
  /** Easy or hard scoring, or none. A change made mid-song applies from the next start. */
  mode: ScoringChoice
  /** Start the next queued song. Resolves false if there is none. */
  onNext(): Promise<boolean>
  onClose(): void
}

/** The title card shows through the intro, if the intro is at least this long. */
const TITLE_CARD_MIN_INTRO = 6
/** It clears this long before the first line, making room for the count-in. */
const TITLE_CARD_CLEAR = 3.4
/** Songs with no lyrics show it for this long. */
const TITLE_CARD_DEFAULT = 6

function stored(key: string, fallback: number): number {
  const value = Number(localStorage.getItem(key))
  return localStorage.getItem(key) != null && Number.isFinite(value) ? value : fallback
}

/** The full-window singing screen. */
/** The rules the notes are followed by. With scoring off nothing is kept, so the gentle ones do. */
const judging = (choice: ScoringChoice): ScoringMode => (choice === 'off' ? 'easy' : choice)

export function Stage({ song, singer, queue, entryId, startKey, best, mode, onNext, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<string | null>(null)
  const [micReady, setMicReady] = useState<boolean | null>(null)
  const [result, setResult] = useState<{ summary: ScoreSummary; analysis: Analysis; voice: VoiceReport; timing: TimingChange[] } | null>(null)
  // What the finished run did to the song's board; 'partial' when it stopped too early to count.
  const [standing, setStanding] = useState<Standing | 'partial' | null>(null)
  const [guide, setGuide] = useState(() => stored('guideVolume', 0))
  const [backing, setBacking] = useState(() => stored('backingVolume', 1))
  // How long the microphone runs behind the music, in milliseconds.
  const [micDelay, setMicDelay] = useState(loadMicDelay)
  const [controlsShown, setControlsShown] = useState(true)
  const [reserved, setReserved] = useState<QueueItem | null>(null)
  // The phone code stays in the corner while singing, so anyone can join in at any time.
  const [phoneCode, setPhoneCode] = useState<string | null>(null)
  useEffect(() => {
    void window.utabako.getRemote().then((remote) => setPhoneCode(remote.qrDataUrl))
  }, [])
  const [phoneMic, setPhoneMic] = useState(false)

  const canvas = useRef<HTMLCanvasElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const lyrics = useRef<LyricsHandle>(null)
  const titleCard = useRef<HTMLDivElement>(null)
  const comboText = useRef<HTMLElement>(null)
  const techniqueChips = useRef<Partial<Record<Technique, HTMLElement | null>>>({})
  const shownCounts = useRef<Partial<Record<Technique, number>>>({})
  const clockText = useRef<HTMLSpanElement>(null)
  const progressBar = useRef<HTMLDivElement>(null)
  const micMeter = useRef<HTMLDivElement>(null)

  const player = useRef<SongPlayer | null>(null)
  // A private copy of the melody: a key change moves these notes up or down,
  // and the song as loaded must stay in its original key.
  const melody = useMemo(() => ({ ...song.melody, notes: song.melody.notes.map((note) => ({ ...note })) }), [song])
  const lane = useRef<PitchLane | null>(null)
  // The mode this run is being scored in.
  const [runMode, setRunMode] = useState(mode)
  const wantedMode = useRef(mode)
  wantedMode.current = mode
  // With scoring off the notes are still followed (the pitch light needs them); nothing is kept.
  const scoringOn = runMode !== 'off'
  const scoringNow = useRef(scoringOn)
  scoringNow.current = scoringOn
  const keeper = useRef(new ScoreKeeper(melody.notes, judging(mode)))
  const hintBox = useRef<HTMLDivElement>(null)
  const analyzer = useRef(new PerformanceAnalyzer(melody.notes, keeper.current))
  // Loudness, tone and pitch habits, gathered alongside the score.
  const profile = useRef(new VoiceProfile(melody.notes))
  // What the microphones heard and when, for working out their delay after the song.
  const delayFinder = useRef(new DelayFinder())
  // The same for phones used as microphones, which share a delay of their own.
  const phoneFinder = useRef(new DelayFinder(MAX_PHONE_DELAY_MS))
  // How loud the singing is right now, 0 to 1: the stars behind the lyrics brighten with it.
  const micLevel = useRef(0)
  // The key the singer has asked for. It is shown straight away; the sound follows.
  const [key, setKey] = useState(0)
  const wantedKey = useRef(0)
  // The key that is sounding, and that the notes on screen are in.
  const keyNow = useRef(0)
  const [rekeying, setRekeying] = useState(false)
  const [keyFailed, setKeyFailed] = useState(false)
  // The key belongs to this turn in the queue: set when the song was added,
  // and saved back there (and for next time) whenever it is changed here.
  const entry = useRef(entryId)
  entry.current = entryId
  const openingKey = useRef(startKey)
  const keyWork = useRef<Promise<void> | null>(null)

  /**
   * Move the whole song up or down. The notes to sing move with it.
   *
   * The music keeps playing in the old key while the new one is prepared, and
   * the two are swapped in place. Pressing again meanwhile is fine: only the
   * key asked for last is switched to.
   */
  const changeKey = useCallback(
    (wanted: number): Promise<void> => {
      const next = Math.max(-MAX_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(wanted)))
      wantedKey.current = next
      setKey(next)
      setKeyFailed(false)
      if (entry.current) void window.utabako.setQueueKey?.(entry.current, next)
      if (keyWork.current) return keyWork.current

      const follow = async () => {
        const current = player.current
        while (current && player.current === current && wantedKey.current !== keyNow.current) {
          const target = wantedKey.current
          try {
            const audio = await current.fetchKeyed(await window.utabako.songInKey(song.manifest.id, target))
            if (player.current !== current) return // the song was left while this was being made
            if (wantedKey.current !== target) continue // asked for another key since: go straight to that one
            current.swap(audio)
            // What was heard so far was in the old key.
            delayFinder.current = new DelayFinder()
            phoneFinder.current = new DelayFinder(MAX_PHONE_DELAY_MS)
            for (const note of melody.notes) note.p += target - keyNow.current
            keyNow.current = target
            lane.current?.rekey()
          } catch (reason) {
            console.error('Key change failed:', reason)
            if (player.current !== current) return
            // Stay in the key that is sounding, and say so.
            wantedKey.current = keyNow.current
            setKey(keyNow.current)
            setKeyFailed(true)
            if (entry.current) void window.utabako.setQueueKey?.(entry.current, keyNow.current)
          }
        }
      }
      setRekeying(true)
      keyWork.current = follow().finally(() => {
        keyWork.current = null
        setRekeying(false)
      })
      return keyWork.current
    },
    [song, melody],
  )
  // The note about a failed key change clears itself.
  useEffect(() => {
    if (!keyFailed) return
    const timer = setTimeout(() => setKeyFailed(false), 4000)
    return () => clearTimeout(timer)
  }, [keyFailed])
  const trail = useRef<TrailPoint[]>([])
  // The pitch map has no size while it is hidden: measure it again when it comes back.
  useEffect(() => {
    if (scoringOn) lane.current?.resize()
  }, [scoringOn])
  const micDelayRef = useRef(micDelay)
  micDelayRef.current = micDelay

  const firstLine = song.lyrics.lines[0]?.start
  const titleUntil = firstLine == null ? TITLE_CARD_DEFAULT : firstLine >= TITLE_CARD_MIN_INTRO ? firstLine - TITLE_CARD_CLEAR : 0

  const finish = useCallback(
    (time?: number) => {
      const heard = profile.current.report()
      // The song just sung shows how late this room's microphones really are: follow it, a step at a time.
      const timing: TimingChange[] = []
      if (localStorage.getItem(AUTO_DELAY_KEY) !== '0') {
        const found = delayFinder.current.find(melody.notes)
        if (found) {
          const from = micDelayRef.current
          const to = nextDelay(from, found.delayMs)
          if (to !== from) {
            timing.push({ kind: 'mic', from, to })
            setMicDelay(to)
            saveMicDelay(to)
          }
        }
        // Phones have one delay between them, kept apart from the computer's microphones.
        const heardByPhone = phoneFinder.current.find(melody.notes)
        if (heardByPhone) {
          const from = stored(PHONE_MIC_DELAY_KEY, DEFAULT_PHONE_MIC_DELAY_MS)
          const to = nextDelay(from, heardByPhone.delayMs, MAX_PHONE_DELAY_MS)
          if (to !== from) {
            timing.push({ kind: 'phone', from, to })
            localStorage.setItem(PHONE_MIC_DELAY_KEY, String(to))
          }
        }
      }
      setResult({ summary: keeper.current.summary(time), analysis: { ...analyzer.current.report(time), dynamics: heard.volume?.dynamics ?? null }, voice: heard, timing })
      setPhase('results')
    },
    [melody],
  )

  // A run that was scored and covered the whole song goes on the board.
  const micWasOn = useRef(false)
  micWasOn.current = micReady === true
  const recorded = useRef<unknown>(null)
  useEffect(() => {
    if (!result) {
      recorded.current = null
      return setStanding(null)
    }
    if (recorded.current === result) return // once per run, even if this effect runs again
    recorded.current = result
    const { summary } = result
    if (!scoringNow.current || !micWasOn.current || summary.notesTotal === 0 || summary.score <= 0) return
    if (summary.notesTotal < melody.notes.length * FULL_RUN_SHARE) return setStanding('partial')
    void window.utabako
      .recordScore?.(song.manifest.id, singer || t('common.you'), summary.score, keyNow.current, keeper.current.mode)
      .then((outcome) => recorded.current === result && setStanding(outcome))
      .catch((reason: unknown) => console.error('Could not save the score:', reason))
  }, [result, melody, song, singer])

  // ---- set-up: audio, microphone, and the per-frame loop
  useEffect(() => {
    let cancelled = false
    let frame = 0
    const context = new AudioContext({ latencyHint: 'interactive' })
    let mics: Microphone[] = []
    const openMics = async () => {
      const chosen = loadMicDevices()
      const opened = await Promise.all((chosen.length ? chosen : ['']).map((id) => Microphone.open(context, id).catch(() => null)))
      return opened.filter((mic): mic is Microphone => mic != null)
    }
    const phone = new PhoneMic()
    let phoneWasOn = false
    const panel = new PitchLane(canvas.current!, melody)
    lane.current = panel
    const onResize = () => panel.resize()
    window.addEventListener('resize', onResize)

    // The pitch light (scoring off). A reading has to last a moment before
    // it is shown, so the light does not flicker between two answers.
    let hintShown: PitchHint | null = null
    let hintSeen: PitchHint | null = null
    let hintSince = 0
    const showHint = (next: PitchHint | null, now: number) => {
      if (next !== hintSeen) {
        hintSeen = next
        hintSince = now
      }
      if (next === hintShown || now - hintSince < (next == null ? 350 : 90)) return
      hintShown = next
      if (hintBox.current) hintBox.current.dataset.state = next ?? 'none'
    }

    const tick = (() => {
      let last = performance.now()
      let lastHud = 0
      return (now: number) => {
        frame = requestAnimationFrame(tick)
        const current = player.current
        if (!current) return
        const dt = Math.min((now - last) / 1000, 0.1)
        last = now
        const time = current.heardTime
        // Show the "phone mic" tag while any phone is singing along.
        const onPhone = phone.active
        if (onPhone !== phoneWasOn) {
          phoneWasOn = onPhone
          setPhoneMic(onPhone)
          if (onPhone) setMicReady(true)
        }
        // Everyone singing is a voice: each of the Mac's microphones, and each phone.
        // The two kinds run behind the music by different amounts.
        const localAt = time - micDelayRef.current / 1000
        const phoneAt = time - stored(PHONE_MIC_DELAY_KEY, DEFAULT_PHONE_MIC_DELAY_MS) / 1000
        const voices: { midi: number | null; at: number; sound: VoiceSound | null }[] = [
          ...mics.map((mic) => ({ midi: mic.read(), at: localAt, sound: mic.sound })),
          ...phone.readAll().map((midi) => ({ midi, at: phoneAt, sound: null })),
        ]
        // They score together: at each moment the voice nearest the note earns the credit.
        let sung: number | null = null
        let sungAt = localAt
        let sungSound: VoiceSound | null = null
        let best = -1
        for (const voice of voices) {
          if (voice.midi == null) continue
          const index = keeper.current.noteAt(voice.at)
          const credit = index >= 0 ? judgeFrame(voice.midi, melody.notes[index].p, keeper.current.mode) : 0
          if (credit > best) {
            best = credit
            sung = voice.midi
            sungAt = voice.at
            sungSound = voice.sound
          }
        }

        if (current.playing) {
          // What the microphone hears now was sung a moment ago.
          const credit = keeper.current.update(sungAt, dt, sung)
          analyzer.current.update(sungAt, dt, sung, keeper.current.noteAt(sungAt), credit)
          profile.current.push(sungAt, dt, sung, keeper.current.noteAt(sungAt), sungSound)
          // The computer's microphones come first in the list, then the phones: each kind has its own delay.
          for (let index = 0; index < voices.length; index++) {
            const midi = voices[index].midi
            if (midi != null) (index < mics.length ? delayFinder : phoneFinder).current.push(time, midi, dt)
          }
          voices.forEach((voice, index) => {
            if (voice.midi == null) return
            const own = voice.midi === sung ? (credit ?? -1) : keeper.current.noteAt(voice.at) >= 0 ? judgeFrame(voice.midi, melody.notes[keeper.current.noteAt(voice.at)].p, keeper.current.mode) : -1
            trail.current.push({ time, midi: voice.midi, credit: own, voice: index })
          })
          while (trail.current.length && trail.current[0].time < time - 10) trail.current.shift()
        }
        if (scoringNow.current) panel.draw(time, keeper.current, trail.current, voices.map((voice) => voice.midi), analyzer.current.vibrato.showing, analyzer.current.events)
        else {
          const aimed = current.playing ? keeper.current.noteAt(sungAt) : -1
          showHint(aimed >= 0 ? pitchHint(sung, melody.notes[aimed].p) : null, now)
        }
        lyrics.current?.update(time)
        if (titleCard.current) titleCard.current.dataset.shown = String(time < titleUntil)

        // The picture follows the sound, never the other way round.
        const picture = video.current
        if (picture && picture.readyState >= 1) {
          if (Math.abs(picture.currentTime - time) > 0.3) picture.currentTime = Math.max(time, 0)
          if (current.playing && picture.paused) void picture.play().catch(() => undefined)
          if (!current.playing && !picture.paused) picture.pause()
        }

        if (now - lastHud > 150) {
          lastHud = now
          if (comboText.current) comboText.current.textContent = String(analyzer.current.combo)
          for (const kind of TECHNIQUES) {
            const chip = techniqueChips.current[kind]
            const count = analyzer.current.count(kind)
            if (!chip || shownCounts.current[kind] === count) continue
            // A chip jumps when its number goes up.
            if (count > (shownCounts.current[kind] ?? 0)) chip.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
            shownCounts.current[kind] = count
            chip.querySelector('b')!.textContent = String(count)
            chip.dataset.lit = String(count > 0)
          }
          if (clockText.current) clockText.current.textContent = `${formatDuration(Math.max(time, 0))} / ${formatDuration(current.duration)}`
          if (progressBar.current) progressBar.current.style.width = `${Math.min((time / current.duration) * 100, 100)}%`
        }
        micLevel.current = Math.max(phone.level, ...mics.map((mic) => mic.level), 0)
        if (micMeter.current) micMeter.current.style.transform = `scaleX(${micLevel.current})`
      }
    })()

    const start = async () => {
      const loaded = await SongPlayer.load(context, song.media)
      if (cancelled) return loaded.dispose()
      loaded.setBackingVolume(stored('backingVolume', 1))
      loaded.setGuideVolume(stored('guideVolume', 0))
      loaded.onEnded = () => finish()
      player.current = loaded

      // Start in the key this singer chose for this turn.
      const remembered = openingKey.current
      if (remembered !== 0) await changeKey(remembered)
      if (cancelled) return

      loaded.play()
      setPhase('playing')
      frame = requestAnimationFrame(tick)

      // Scoring needs the microphone, but singing does not. The music starts
      // straight away and scoring joins in once the microphone is available,
      // so a permission prompt never holds up the song.
      const allowed = await window.utabako.allowMicrophone().catch(() => false)
      const opened = allowed ? await openMics() : []
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics = opened
      setMicReady((already) => already === true || opened.length > 0)
    }

    // A different microphone was chosen (here or from a tablet): switch to it mid-song.
    const switchMic = async () => {
      mics.forEach((mic) => mic.close())
      mics = []
      const opened = await openMics()
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics = opened
      setMicReady((already) => already === true || opened.length > 0)
    }
    window.addEventListener(MIC_CHANGED, switchMic)

    start().catch((reason: unknown) => {
      if (cancelled) return
      setError(reason instanceof Error ? reason.message : String(reason))
      setPhase('error')
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      window.removeEventListener(MIC_CHANGED, switchMic)
      player.current?.dispose()
      player.current = null
      mics.forEach((mic) => mic.close())
      phone.close()
      void context.close()
    }
  }, [song, melody, changeKey, finish, titleUntil])

  // ---- controls
  const toggle = useCallback(() => {
    const current = player.current
    if (!current || (phase !== 'playing' && phase !== 'paused')) return
    if (current.playing) {
      current.pause()
      setPhase('paused')
    } else {
      current.play()
      setPhase('playing')
    }
  }, [phase])

  const restart = useCallback(() => {
    const current = player.current
    if (!current) return
    keeper.current = new ScoreKeeper(melody.notes, judging(wantedMode.current))
    setRunMode(wantedMode.current)
    analyzer.current = new PerformanceAnalyzer(melody.notes, keeper.current)
    profile.current = new VoiceProfile(melody.notes)
    delayFinder.current = new DelayFinder()
    phoneFinder.current = new DelayFinder(MAX_PHONE_DELAY_MS)
    trail.current = []
    shownCounts.current = {}
    setResult(null)
    current.seek(0)
    current.play()
    setPhase('playing')
  }, [melody])

  const finishEarly = useCallback(() => {
    const current = player.current
    if (!current || phase === 'results') return
    const time = current.heardTime
    current.pause()
    finish(time)
  }, [phase, finish])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return
      if (event.code === 'Space') {
        event.preventDefault()
        toggle()
      } else if (event.key === 'Escape') onClose()
      else if (event.key === 'r') restart()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, restart, onClose])

  // ---- phone remotes: report what is happening, and obey their buttons
  useEffect(() => {
    const shown = phase === 'playing' || phase === 'paused' || phase === 'results' ? phase : 'idle'
    window.utabako.reportStage?.({ phase: shown, music: backing, guide, key })
  }, [phase, backing, guide, key])
  useEffect(() => () => window.utabako.reportStage?.({ phase: 'idle', music: stored('backingVolume', 1), guide: stored('guideVolume', 0), key: 0 }), [])

  const remote = useRef<(command: string) => void>(() => undefined)
  remote.current = (command) => {
    const step = (value: number, by: number) => Math.round(Math.min(Math.max(value + by, 0), 1) * 10) / 10
    if (command === 'toggle') toggle()
    else if (command === 'restart') restart()
    else if (command === 'stop') finishEarly()
    else if (command === 'musicUp') changeBacking(step(backing, 0.1))
    else if (command === 'musicDown') changeBacking(step(backing, -0.1))
    else if (command === 'guideUp') changeGuide(step(guide, 0.1))
    else if (command === 'guideDown') changeGuide(step(guide, -0.1))
    else if (command === 'keyUp') void changeKey(wantedKey.current + 1)
    else if (command === 'keyDown') void changeKey(wantedKey.current - 1)
  }
  useEffect(() => window.utabako.onRemoteCommand?.((command) => remote.current(command)), [])

  // Like a TV: the controls get out of the way until the mouse moves.
  useEffect(() => {
    let timer = window.setTimeout(() => setControlsShown(false), 3000)
    const wake = () => {
      setControlsShown(true)
      clearTimeout(timer)
      timer = window.setTimeout(() => setControlsShown(false), 3000)
    }
    window.addEventListener('mousemove', wake)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('mousemove', wake)
    }
  }, [])

  // When someone adds a song (from a phone, say), announce it on screen.
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = new Set(queue.map((item) => item.id))
    const added = known.current ? queue.filter((item) => !known.current!.has(item.id)) : []
    known.current = ids
    if (added.length === 0) return
    setReserved(added[added.length - 1])
    const timer = setTimeout(() => setReserved(null), 6000)
    return () => clearTimeout(timer)
  }, [queue])

  const changeGuide = (value: number) => {
    setGuide(value)
    localStorage.setItem('guideVolume', String(value))
    player.current?.setGuideVolume(value)
  }
  const changeBacking = (value: number) => {
    setBacking(value)
    localStorage.setItem('backingVolume', String(value))
    player.current?.setBackingVolume(value)
  }
  const changeMicDelay = (value: number) => {
    setMicDelay(value)
    saveMicDelay(value)
  }

  const { manifest, media } = song
  const upNext = queue.find((item) => item.status === 'ready') ?? null
  const showControls = controlsShown || phase === 'paused'

  return (
    <div className={`stage phase-${phase} ${showControls ? 'controls-shown' : 'controls-hidden'}`}>
      {media.video ? (
        <video ref={video} className="backdrop" src={media.video} muted playsInline preload="auto" />
      ) : (
        <div className="backdrop plain" style={media.cover ? { backgroundImage: `url(${media.cover})` } : undefined} />
      )}
      {/* A song with no video of its own is sung under the stars. */}
      {!media.video && phase !== 'results' && <StageStars energy={micLevel} />}

      <section className={`pitch-panel ${scoringOn ? '' : 'no-map'}`}>
        <header className="panel-strip">
          <div className="strip-song">
            <span className="strip-note">♪</span>
            <span className="strip-title">{manifest.title}</span>
            {manifest.artist && <span className="strip-artist">{manifest.artist}</span>}
            {best && scoringOn && (
              <span className="to-beat" title={t('score.toBeat', { singer: best.singer })}>
                <StarIcon />
                <b>{best.score.toFixed(3)}</b>
                {best.singer}
              </span>
            )}
          </div>
          <div className="strip-stats">
            <span className="strip-singer">{singer || t('common.you')}</span>
            {runMode === 'easy' && (
              <span className="mode-tag" title={t('settings.scoring.easyHint')}>
                {t('settings.scoring.easy')}
              </span>
            )}
            {phoneMic && <span className="phone-mic">{t('stage.phoneMic')}</span>}
            {!scoringOn && (
              <div className="pitch-hint" ref={hintBox} data-state="none" role="img" aria-label={t('stage.hint')}>
                <span className="flat">{t('stage.hint.flat')}</span>
                <span className="on">{t('stage.hint.on')}</span>
                <span className="sharp">{t('stage.hint.sharp')}</span>
              </div>
            )}
            {scoringOn && (
              <span className="stat">
                <span className="stat-name">{t('stage.combo')}</span>
                <b ref={comboText}>0</b>
              </span>
            )}
            {scoringOn && TECHNIQUES.map((kind) => (
              <span
                key={kind}
                className="chip"
                data-lit="false"
                title={t(`technique.${kind}`)}
                style={{ ['--tone' as string]: TECHNIQUE_ART[kind].color }}
                ref={(element) => {
                  techniqueChips.current[kind] = element
                }}
              >
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={TECHNIQUE_ART[kind].path} />
                </svg>
                <span className="chip-name">{t(`technique.${kind}`)}</span>
                <b>0</b>
              </span>
            ))}
          </div>
        </header>
        <div className="pitch-canvas">
          <canvas ref={canvas} />
          {micReady === false && <div className="panel-note">{t('stage.noMic')}</div>}
          {manifest.noteCount === 0 && <div className="panel-note">{t('stage.noMelody')}</div>}
        </div>
      </section>

      {reserved && (
        <div className="reserved" key={reserved.id}>
          <span className="reserved-tag">{t('stage.added')}</span>
          <span className="reserved-title">{reserved.title}</span>
          <span className="reserved-singer">{reserved.singer}</span>
        </div>
      )}

      <div className="title-card" ref={titleCard} data-shown="false">
        <div className="title-card-title">{manifest.title}</div>
        {manifest.artist && <div className="title-card-artist">{manifest.artist}</div>}
        <div className="title-card-singer">{t('stage.sungBy', { name: singer || t('common.you') })}</div>
      </div>

      <LyricsView ref={lyrics} lines={song.lyrics.lines} />

      {phoneCode && (
        <div className="stage-qr">
          <img src={phoneCode} alt="" />
          <span>{t('stage.qr')}</span>
        </div>
      )}

      <footer className="stage-bottom">
        <div className="progress">
          <div ref={progressBar} className="progress-fill" />
        </div>
        <div className="controls">
          <button className="icon round" onClick={toggle} title="Play or pause (Space)" aria-label={t(phase === 'paused' ? 'stage.resume' : 'stage.pause')}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              {phase === 'paused' ? <path d="M4.5 2.4v11.2a.6.6 0 0 0 .92.5l8.6-5.6a.6.6 0 0 0 0-1l-8.6-5.6a.6.6 0 0 0-.92.5z" /> : <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />}
            </svg>
          </button>
          <button className="ghost" onClick={restart} title="Start again (R)">
            {t('stage.restart')}
          </button>
          <button className="ghost" onClick={finishEarly}>
            {t('stage.finish')}
          </button>
          <span ref={clockText} className="clock" />
          <span className="spacer" />
          <div className="key-control" title={t('stage.keyFor', { name: singer || t('common.you') })}>
            {t('stage.key')}
            <button className="icon tool" aria-label={`${t('stage.key')} −1`} disabled={key <= -MAX_KEY_SHIFT} onClick={() => void changeKey(wantedKey.current - 1)}>
              −
            </button>
            <output>{key > 0 ? `+${key}` : key}</output>
            <button className="icon tool" aria-label={`${t('stage.key')} +1`} disabled={key >= MAX_KEY_SHIFT} onClick={() => void changeKey(wantedKey.current + 1)}>
              +
            </button>
          </div>
          <label className="slider" title="Hear the original singer quietly as a guide">
            {t('stage.guide')}
            <input type="range" min="0" max="1" step="0.05" value={guide} onChange={(event) => changeGuide(Number(event.target.value))} />
          </label>
          <label className="slider">
            {t('stage.music')}
            <input type="range" min="0" max="1" step="0.05" value={backing} onChange={(event) => changeBacking(Number(event.target.value))} />
          </label>
          <label className="slider" title="Raise this if notes you sing on time are marked late (Bluetooth speakers, TVs)">
            {t('stage.micDelay', { ms: micDelay })}
            <input type="range" min="0" max="500" step="5" value={micDelay} onChange={(event) => changeMicDelay(Number(event.target.value))} />
          </label>
          <div className="mic-level" title="Microphone level">
            <MicIcon />
            <div className="mic-meter">
              <div ref={micMeter} />
            </div>
          </div>
          <button className="ghost" onClick={onClose} title="Leave (Esc)">
            {t('stage.exit')}
          </button>
        </div>
      </footer>

      {rekeying && phase !== 'loading' && (
        <div className="stage-toast" role="status">
          {t('stage.changingKey', { key: key > 0 ? `+${key}` : key === 0 ? t('stage.keyOriginalShort') : String(key) })}
          <span className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
      {phase === 'paused' && (
        <div className="stage-paused" role="status">
          <svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
          </svg>
          <b>{t('stage.paused')}</b>
          <span>{t('stage.pausedHint')}</span>
        </div>
      )}
      {keyFailed && !rekeying && (
        <div className="stage-toast" role="status">
          {t('stage.keyFailed')}
        </div>
      )}
      {phase === 'loading' && <div className="stage-cover">{t('stage.loading', { title: manifest.title })}</div>}
      {phase === 'error' && (
        <div className="stage-cover">
          <p>{t('stage.failed')}</p>
          <p className="hint">{error}</p>
          <button className="primary" onClick={onClose}>
            {t('common.back')}
          </button>
        </div>
      )}
      {phase === 'results' && result && (
        <ScoreReport
          title={manifest.title}
          artist={manifest.artist}
          singer={singer || t('common.you')}
          summary={result.summary}
          analysis={result.analysis}
          voice={result.voice}
          timing={result.timing}
          scored={micReady === true && scoringOn}
          off={!scoringOn}
          standing={standing}
          upNext={upNext}
          onAgain={restart}
          onNext={() => void onNext().then((started) => !started && onClose())}
          onClose={onClose}
        />
      )}
    </div>
  )
}
