import { t } from '@shared/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PerformanceAnalyzer, type Analysis } from '@shared/analysis'
import { worthKeeping, type PerformanceDraft } from '@shared/performance'
import { FULL_RUN_SHARE, type ScoreEntry, type Standing } from '@shared/scoreboard'
import { FrameWatch } from '@shared/efficiency'
import { AUTO_DELAY_KEY, DelayFinder, MAX_PHONE_DELAY_MS, nextDelay, type TimingChange } from '@shared/autoDelay'
import { judgeFrame, pitchHint, ScoreKeeper, type PitchHint, type ScoreSummary, type ScoringChoice, type ScoringMode } from '@shared/scoring'
import { waitAt } from '@shared/gaps'
import { TECHNIQUE_ART } from '@shared/techniqueArt'
import { TECHNIQUES, type Technique } from '@shared/techniques'
import { VoiceProfile, type VoiceReport, type VoiceSound } from '@shared/voice'
import { formatDuration, MAX_KEY_SHIFT, type LoadedSong, type QueueItem } from '@shared/types'
import { encodeWav } from '@shared/wav'
import { packEvent } from '@shared/stageFeed'
import { Microphone } from '../audio/mic'
import { VoiceMonitor } from '../audio/monitor'
import { loadMicDelay, saveMicDelay } from '../audio/calibrate'
import { loadMicDevices, MIC_CHANGED } from '../audio/micDevice'
import { DEFAULT_PHONE_MIC_DELAY_MS, PHONE_MIC_DELAY_KEY, PhoneMic } from '../audio/phoneMic'
import { followOutput } from '../audio/output'
import { SongPlayer } from '../audio/player'
import { coversOn, VoiceRecorder, type Take } from '../audio/recorder'
import { effects, efficiencyChoice } from '../efficiency'
import { GearIcon, MicIcon, StarIcon } from '../icons'
import { LyricsView, type LyricsHandle } from './LyricsView'
import { PitchLane, type TrailPoint } from './PitchLane'
import { QuickSettings } from './QuickSettings'
import { startHeartbeat } from './heartbeat'
import { ScoreReport } from './ScoreReport'
import { StageStars } from './StageStars'
import { hostClock, stageFeed } from '../stageFeed'
import { watchParty } from '../watchParty'
import { CaptureLag } from '../audio/captureLag'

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
  /** Called once if the computer could not keep up with drawing this song. */
  onStruggling?(): void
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
/** How far the skip buttons and the arrow keys move through the song, in seconds. */
const SKIP_SECONDS = 10
/** Lyric lines with less than this between them are drawn as one stretch on the progress line. */
const SUNG_GAP_SECONDS = 4

/**
 * A turning arrow with the number of seconds inside it: anticlockwise for
 * back, clockwise for forward. `plain` leaves the number out, for the larger
 * confirmation in the middle of the screen, which says it in words.
 */
function SkipIcon({ back, plain }: { back?: boolean; plain?: boolean }) {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g transform={back ? undefined : 'translate(26 0) scale(-1 1)'}>
        <path d="M13 5.2a8.8 8.8 0 1 1-7.9 4.9" />
        <path d="M16 2.2 12.8 5.2 16 8.2" />
      </g>
      {!plain && (
        <text x="13" y="17.6" textAnchor="middle" fontSize="8.6" fontWeight="700" fill="currentColor" stroke="none">
          {SKIP_SECONDS}
        </text>
      )}
    </svg>
  )
}

/** What a finished run leaves for the history: the voice as recorded, and how it was heard. */
interface RunRecord {
  /** The singer's voice; null when it was not recorded. */
  take: Take | null
  /** The microphone delay in use while it was sung, in milliseconds. */
  micDelayMs: number
  /** Whether that delay was following the singing by itself. */
  delayLearned: boolean
  /** A phone was the microphone for some of it: phones send pitch, not sound, so there is no cover. */
  phone: boolean
}

/** The rules the notes are followed by. With scoring off nothing is kept, so the gentle ones do. */
const judging = (choice: ScoringChoice): ScoringMode => (choice === 'off' ? 'easy' : choice)

export function Stage({ song, singer, queue, entryId, startKey, best, mode, onNext, onClose, onStruggling }: Props) {
  const [phase, setPhase] = useState<Phase>('loading')
  // The loop below runs on every frame and must not start over when the phase changes, so it reads the phase from here.
  const phaseNow = useRef(phase)
  phaseNow.current = phase
  // How much decoration this song is drawn with: decided as it opens (efficiency mode, or reduced motion).
  const look = useRef(effects()).current
  // Whether the frames of this song kept arriving on time. A computer that could not keep up is offered efficiency mode afterwards.
  const frames = useRef(new FrameWatch())
  const struggling = useRef(onStruggling)
  struggling.current = onStruggling
  const [error, setError] = useState<string | null>(null)
  const [micReady, setMicReady] = useState<boolean | null>(null)
  const [result, setResult] = useState<{ summary: ScoreSummary; analysis: Analysis; voice: VoiceReport; timing: TimingChange[]; run: RunRecord } | null>(null)
  // What the finished run did to the song's board; 'partial' when it stopped too early to count.
  const [standing, setStanding] = useState<Standing | 'partial' | null>(null)
  const [guide, setGuide] = useState(() => stored('guideVolume', 0))
  const [backing, setBacking] = useState(() => stored('backingVolume', 1))
  // How long the microphone runs behind the music, in milliseconds.
  const [micDelay, setMicDelay] = useState(loadMicDelay)
  const [controlsShown, setControlsShown] = useState(true)
  // The quick settings panel, opened from the control bar.
  const [settingsOpen, setSettingsOpen] = useState(false)
  // A video's opening is skipped unless the whole recording is asked for (from the quick settings).
  const [whole, setWhole] = useState(false)
  // A long intro or interlude going on now, which a button offers to skip.
  const [wait, setWait] = useState<'intro' | 'interlude' | null>(null)
  const shownWait = useRef<'intro' | 'interlude' | null>(null)
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const [reserved, setReserved] = useState<QueueItem | null>(null)
  // The phone code stays in the corner while singing, so anyone can join in at any time.
  const [phoneCode, setPhoneCode] = useState<string | null>(null)
  useEffect(() => {
    void window.utabako.getRemote().then((remote) => setPhoneCode(remote.qrDataUrl))
  }, [])
  const [phoneMic, setPhoneMic] = useState(false)
  // The singer's voice being recorded for a cover (Settings can switch that off). Kept on this computer only.
  const recorder = useRef<VoiceRecorder | null>(null)
  const [recording, setRecording] = useState(false)
  // Whether a phone has been the microphone at any point in this run.
  const phoneHeard = useRef(false)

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
            stageFeed.state()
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
  // A watch party's viewers who draw this screen themselves are told what it shows (see ../stageFeed).
  // How many of the techniques spotted so far they have been told of:
  const toldEvents = useRef(0)
  const singerNow = useRef(singer)
  singerNow.current = singer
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
      // What this run leaves for the history, as it stood while it was sung (before the timing below moves).
      const learning = localStorage.getItem(AUTO_DELAY_KEY) !== '0'
      const run: RunRecord = { take: phoneHeard.current ? null : (recorder.current?.take() ?? null), micDelayMs: micDelayRef.current, delayLearned: learning, phone: phoneHeard.current }
      // The song just sung shows how late this room's microphones really are: follow it, a step at a time.
      const timing: TimingChange[] = []
      if (learning) {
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
      if (frames.current.struggling) struggling.current?.()
      const summary = keeper.current.summary(time)
      setResult({ summary, analysis: { ...analyzer.current.report(time), dynamics: heard.volume?.dynamics ?? null }, voice: heard, timing, run })
      setPhase('results')
      stageFeed.finished({ t: 'result', at: hostClock(), score: scoringNow.current && micWasOn.current && summary.notesTotal > 0 ? summary.score : null, notesHit: summary.notesHit, notesTotal: summary.notesTotal })
    },
    [melody],
  )

  // A run that was scored and covered the whole song goes on the board.
  const micWasOn = useRef(false)
  // Counts up whenever the remotes should be told afresh where the song has got to.
  const [beat, setBeat] = useState(0)
  // Whether this run was jumped about in. Such a run did not cover the song once through.
  const scrubbed = useRef(false)
  micWasOn.current = micReady === true
  const recorded = useRef<unknown>(null)
  useEffect(() => {
    if (!result) {
      recorded.current = null
      return setStanding(null)
    }
    if (recorded.current === result) return // once per run, even if this effect runs again
    recorded.current = result
    const { summary, run } = result
    // Anything that was sung goes in the history, with the cover when the voice was recorded.
    // Both are kept on this computer and nowhere else.
    if (micWasOn.current && summary.notesTotal > 0 && summary.score > 0) {
      const take = run.take && worthKeeping(run.take.samples.length / run.take.sampleRate, run.take.peak) ? run.take : null
      const draft: PerformanceDraft = {
        songId: song.manifest.id,
        title: song.manifest.title,
        artist: song.manifest.artist,
        singer: singer || t('common.you'),
        at: new Date().toISOString(),
        score: scoringNow.current ? summary.score : null,
        mode: scoringNow.current ? keeper.current.mode : 'off',
        key: keyNow.current,
        micDelayMs: run.micDelayMs,
        mic: run.phone ? 'phone' : 'computer',
        full: !scrubbed.current && summary.notesTotal >= melody.notes.length * FULL_RUN_SHARE,
        cover: take ? { seconds: take.samples.length / take.sampleRate, sampleRate: take.sampleRate, songStart: take.songStart, outputLatencyMs: take.outputLatencyMs, delayLearned: run.delayLearned } : null,
      }
      // Writing a whole song of sound takes a moment: it waits until the results have come up.
      setTimeout(() => {
        void window.utabako.savePerformance?.(draft, take ? encodeWav([take.samples], take.sampleRate) : null).catch((reason: unknown) => console.error('Could not keep the performance:', reason))
      }, 1200)
    }
    if (!scoringNow.current || !micWasOn.current || summary.notesTotal === 0 || summary.score <= 0) return
    if (scrubbed.current || summary.notesTotal < melody.notes.length * FULL_RUN_SHARE) return setStanding('partial')
    void window.utabako
      .recordScore?.(song.manifest.id, singer || t('common.you'), summary.score, keyNow.current, keeper.current.mode)
      .then((outcome) => recorded.current === result && setStanding(outcome))
      .catch((reason: unknown) => console.error('Could not save the score:', reason))
  }, [result, melody, song, singer])

  // ---- set-up: audio, microphone, and the per-frame loop
  useEffect(() => {
    let cancelled = false
    let stopBeat = () => {}
    const context = new AudioContext({ latencyHint: 'interactive' })
    // Play through the speakers chosen in Settings, and move over if that choice changes mid-song.
    const unfollowOutput = followOutput(context)
    let mics: Microphone[] = []
    const openMics = async () => {
      const chosen = loadMicDevices()
      const opened = await Promise.all((chosen.length ? chosen : ['']).map((id) => Microphone.open(context, id).catch(() => null)))
      return opened.filter((mic): mic is Microphone => mic != null)
    }
    // The microphones played through the speakers, if that is switched on. Phones are not: they send a pitch, not sound.
    const monitor = new VoiceMonitor(context, efficiencyChoice().on)
    const hear = (opened: Microphone[]) => monitor.setMics(opened.map((mic) => ({ source: mic.source, latency: mic.latency })))
    const phone = new PhoneMic()
    let phoneWasOn = false
    // For a watch party's viewers who draw this screen: how late the sound they are sent is (see ../audio/captureLag).
    let lagMeter: CaptureLag | null = null
    let lagTold: number | null = null
    let lagReadAt = 0
    const panel = new PitchLane(canvas.current!, melody, song.lyrics.lines, { glow: look.stage.glow, sparks: look.stage.sparks, pixelRatio: look.stage.mapPixelRatio })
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
      let lastDrawn = 0
      let count = 0
      return (now: number, drawn = true) => {
        const current = player.current
        if (!current) return
        // The results are up and cover everything here: nothing to listen for, and nothing to draw that anyone would see.
        if (phaseNow.current === 'results') {
          last = now
          lastDrawn = 0
          monitor.setActive(false)
          return
        }
        monitor.setActive(true)
        monitor.watch(now)
        const dt = Math.min((now - last) / 1000, 0.1)
        last = now
        // How long since the last frame the window really drew, while the song is playing.
        if (drawn) {
          if (current.playing && lastDrawn > 0) frames.current.push(now - lastDrawn)
          lastDrawn = current.playing ? now : 0
        }
        count++
        const time = current.heardTime
        // Show the "phone mic" tag while any phone is singing along.
        const onPhone = phone.active
        if (onPhone !== phoneWasOn) {
          phoneWasOn = onPhone
          setPhoneMic(onPhone)
          if (onPhone) setMicReady(true)
        }
        if (onPhone && current.playing) phoneHeard.current = true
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
        // The credit each voice is earning this frame, for the viewers of a watch party.
        const owns = voices.map(() => -1)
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
            const own = (owns[index] = voice.midi === sung ? (credit ?? -1) : keeper.current.noteAt(voice.at) >= 0 ? judgeFrame(voice.midi, melody.notes[keeper.current.noteAt(voice.at)].p, keeper.current.mode) : -1)
            trail.current.push({ time, midi: voice.midi, credit: own, voice: index })
          })
          while (trail.current.length && trail.current[0].time < time - 10) trail.current.shift()
        }
        if (scoringNow.current) {
          // The singing is heard and scored on every frame; in efficiency mode the map is drawn on every other one.
          if (count % look.stage.mapEvery === 0) panel.draw(time, keeper.current, trail.current, voices.map((voice) => voice.midi), analyzer.current.vibrato.showing, analyzer.current.events)
        } else {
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
        }
        const waiting = waitAt(song.lyrics.lines, time, current.start)?.kind ?? null
        if (waiting !== shownWait.current) setWait((shownWait.current = waiting))
        // The clock and the line follow the song, or the pointer while it is being dragged along the line.
        if (now - lastHud < 1 || scrubbing.current != null) {
          // Counted from where the song starts, which for a video with an opening is not zero.
          const shown = scrubbing.current != null ? scrubbing.current * current.length : Math.max(time - current.start, 0)
          if (clockText.current) clockText.current.textContent = `${formatDuration(shown)} / ${formatDuration(current.length)}`
          const share = Math.min(shown / current.length, 1)
          if (progressBar.current) progressBar.current.style.width = `${share * 100}%`
          if (scrubBar.current) {
            scrubBar.current.setAttribute('aria-valuenow', String(Math.round(share * 100)))
            scrubBar.current.setAttribute('aria-valuetext', formatDuration(shown))
          }
        }
        micLevel.current = Math.max(phone.level, ...mics.map((mic) => mic.level), 0)
        if (micMeter.current) micMeter.current.style.transform = `scaleX(${micLevel.current})`

        if (stageFeed.wanted) {
          const picked = watchParty.captured
          if (lagMeter && lagMeter.track !== picked) {
            lagMeter.close()
            lagMeter = null
            lagTold = null
          }
          if (!lagMeter && picked) lagMeter = new CaptureLag(context, current, picked)
          if (lagMeter && current.playing && now - lagReadAt > 700) {
            lagReadAt = now
            lagMeter.measure()
            const lag = lagMeter.value
            // Said again only when it has really moved: a millisecond or two either way is the measuring.
            if (lag != null && (lagTold == null || Math.abs(lag - lagTold) >= 4)) stageFeed.lag((lagTold = lag))
          }
          const judged = current.playing ? keeper.current.noteAt(sungAt) : -1
          const events = analyzer.current.events
          const fresh = events.length > toldEvents.current ? events.slice(toldEvents.current).map(packEvent) : undefined
          toldEvents.current = events.length
          stageFeed.frame({
            t: 'f',
            at: hostClock(),
            time: Math.round(time * 1000) / 1000,
            on: current.playing,
            v: voices.map((voice) => (voice.midi == null ? null : Math.round(voice.midi * 100) / 100)),
            c: owns.map((credit) => Math.round(credit * 100) / 100),
            n: judged,
            s: judged >= 0 ? Math.round(keeper.current.share(judged) * 100) : 0,
            vib: analyzer.current.vibrato.showing,
            combo: analyzer.current.combo,
            level: Math.round(Math.min(micLevel.current, 1) * 100),
            ...(fresh ? { e: fresh } : {}),
          })
        }
      }
    })()

    // Record the voice from these microphones, if covers are switched on. Only
    // the microphones are listened to: the music is never part of a recording.
    const record = async (opened: Microphone[]) => {
      const current = player.current
      if (!current || opened.length === 0 || !coversOn()) return
      try {
        if (!recorder.current) {
          const made = await VoiceRecorder.start(context, current.segments, current.duration)
          if (cancelled || recorder.current) return made.close()
          recorder.current = made
          setRecording(true)
        }
        for (const mic of opened) recorder.current.listenTo(mic.source)
      } catch (reason) {
        console.error('Could not start recording the voice:', reason)
      }
    }

    const start = async () => {
      const loaded = await SongPlayer.load(context, song.media)
      if (song.manifest.span) loaded.setSpan(song.manifest.span.start, song.manifest.span.end)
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
      stageFeed.open(
        { t: 'song', title: song.manifest.title, artist: song.manifest.artist, singer: singerNow.current || t('common.you'), notes: song.melody.notes.map((note) => [note.t, note.d, note.p]), lines: song.lyrics.lines },
        () => {
          // Whoever is told this knows every technique so far; frames after it add only the new ones.
          toldEvents.current = analyzer.current.events.length
          return {
            t: 'state',
            at: hostClock(),
            key: keyNow.current,
            mode: scoringNow.current ? keeper.current.mode : 'off',
            start: loaded.start,
            length: loaded.length,
            shares: melody.notes.map((_, index) => Math.round(keeper.current.share(index) * 100)),
            events: analyzer.current.events.map(packEvent),
            lead: Math.round((context.outputLatency || 0) * 1000),
            lag: lagTold,
          }
        },
      )
      // Once a frame, or from a timer if the window stops drawing: the singing is scored either way.
      stopBeat = startHeartbeat(tick)

      // Scoring needs the microphone, but singing does not. The music starts
      // straight away and scoring joins in once the microphone is available,
      // so a permission prompt never holds up the song.
      const allowed = await window.utabako.allowMicrophone().catch(() => false)
      const opened = allowed ? await openMics() : []
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics = opened
      setMicReady((already) => already === true || opened.length > 0)
      hear(opened)
      void record(opened)
    }

    // A different microphone was chosen (here or from a tablet): switch to it mid-song.
    const switchMic = async () => {
      mics.forEach((mic) => mic.close())
      mics = []
      hear([])
      const opened = await openMics()
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics = opened
      setMicReady((already) => already === true || opened.length > 0)
      hear(opened)
      void record(opened)
    }
    window.addEventListener(MIC_CHANGED, switchMic)

    start().catch((reason: unknown) => {
      if (cancelled) return
      setError(reason instanceof Error ? reason.message : String(reason))
      setPhase('error')
    })

    return () => {
      cancelled = true
      stopBeat()
      stageFeed.close()
      lagMeter?.close()
      window.removeEventListener('resize', onResize)
      window.removeEventListener(MIC_CHANGED, switchMic)
      player.current?.dispose()
      player.current = null
      monitor.close()
      mics.forEach((mic) => mic.close())
      recorder.current?.close()
      recorder.current = null
      phone.close()
      unfollowOutput()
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
    frames.current = new FrameWatch()
    scrubbed.current = false
    recorder.current?.clear()
    phoneHeard.current = false
    shownCounts.current = {}
    setResult(null)
    current.seek(current.start)
    current.play()
    setPhase('playing')
    // (After this render, when the mode the run is scored in has settled.)
    setTimeout(() => stageFeed.state(), 0)
  }, [melody])

  /**
   * Jump to another place in the song.
   *
   * Going back wipes what was sung from there on, so it is judged afresh the
   * second time. Either way the run no longer covers the song once through,
   * so it is kept off the score board.
   */
  const seekTo = useCallback(
    (seconds: number) => {
      const current = player.current
      if (!current || (phase !== 'playing' && phase !== 'paused')) return
      const from = current.time
      const to = Math.min(Math.max(seconds, current.start), Math.max(current.end - 1, current.start))
      current.seek(to)
      scrubbed.current = true
      setBeat((count) => count + 1) // tell the remotes where the song is now
      if (to < from) {
        keeper.current.rewindTo(to)
        recorder.current?.rewindTo(to)
        trail.current = trail.current.filter((point) => point.time <= to)
      }
      stageFeed.state()
      // The delay finders read the song in order; after a jump they start again.
      delayFinder.current = new DelayFinder()
      phoneFinder.current = new DelayFinder(MAX_PHONE_DELAY_MS)
    },
    [phase],
  )
  /** Jump over the intro or interlude going on now. Nothing is sung in it, so the run still counts in full. */
  const skipWait = useCallback(() => {
    const current = player.current
    if (!current || (phase !== 'playing' && phase !== 'paused')) return
    const waiting = waitAt(song.lyrics.lines, current.time, current.start)
    if (!waiting) return
    current.seek(waiting.to)
    setBeat((count) => count + 1)
    delayFinder.current = new DelayFinder()
    phoneFinder.current = new DelayFinder(MAX_PHONE_DELAY_MS)
  }, [phase, song])

  // A skip is confirmed on screen for a moment: which way, and how far. Skips
  // made in quick succession add up, so three taps read "30 s".
  const [skipped, setSkipped] = useState<{ by: number; id: number } | null>(null)
  const lastSkip = useRef({ at: 0, by: 0 })
  const skip = useCallback(
    (by: number) => {
      if (!player.current) return
      seekTo(player.current.time + by)
      const now = performance.now()
      const sameWay = now - lastSkip.current.at < 900 && Math.sign(lastSkip.current.by) === Math.sign(by)
      lastSkip.current = { at: now, by: sameWay ? lastSkip.current.by + by : by }
      setSkipped({ by: lastSkip.current.by, id: now })
    },
    [seekTo],
  )

  // Scrubbing: while the progress line is being dragged, `scrubbing` holds where
  // the song would go (a share of its length, 0-1); it goes there on release.
  // Pointing at the line, dragging or not, shows the time at that place.
  const scrubbing = useRef<number | null>(null)
  const scrubBar = useRef<HTMLDivElement>(null)
  const scrubTime = useRef<HTMLSpanElement>(null)
  const scrubShare = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1)
  }
  const pointAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const share = scrubShare(event)
    event.currentTarget.style.setProperty('--at', String(share))
    if (scrubTime.current && player.current) scrubTime.current.textContent = formatDuration(share * player.current.length)
    return share
  }
  const onScrubStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!player.current) return
    scrubbing.current = pointAt(event)
    event.currentTarget.dataset.dragging = 'true'
    // Keep following the pointer if it strays off the thin line while dragging.
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // some pointers cannot be captured; dragging still works while over the line
    }
  }
  const onScrubMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const share = pointAt(event)
    if (scrubbing.current != null) scrubbing.current = share
  }
  const onScrubEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    delete event.currentTarget.dataset.dragging
    if (scrubbing.current == null || !player.current) return
    const share = scrubShare(event)
    scrubbing.current = null
    seekTo(player.current.start + share * player.current.length)
  }
  const onScrubCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    delete event.currentTarget.dataset.dragging
    scrubbing.current = null
  }

  // Where the singing is, as shares of the song: lines closer together than a
  // breath are one stretch. Drawn on the progress line, so a verse is easy to find.
  const sungParts = useMemo(() => {
    // The line shows the part that is played: the song's span, or the whole recording.
    const span = whole ? undefined : song.manifest.span
    const begin = span?.start ?? 0
    const length = (span?.end ?? song.manifest.duration) - begin
    const parts: { from: number; to: number }[] = []
    if (!(length > 0)) return parts
    const share = (seconds: number) => Math.min(Math.max((seconds - begin) / length, 0), 1)
    for (const line of song.lyrics.lines) {
      const last = parts[parts.length - 1]
      if (last && share(line.start) - last.to < SUNG_GAP_SECONDS / length) last.to = share(line.end)
      else parts.push({ from: share(line.start), to: share(line.end) })
    }
    return parts
  }, [song, whole])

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
      // With the quick settings open, Escape puts them away, and keys pressed inside them are theirs.
      if (settingsOpen) {
        if (event.key === 'Escape') return setSettingsOpen(false)
        if (event.target instanceof HTMLElement && event.target.closest('.stage-settings')) return
      }
      if (event.code === 'Space') {
        event.preventDefault()
        toggle()
      } else if (event.key === 'Escape') onClose()
      else if (event.key === 'r') restart()
      else if (event.key === 'ArrowLeft') skip(event.shiftKey ? -SKIP_SECONDS * 3 : -SKIP_SECONDS)
      else if (event.key === 'ArrowRight') skip(event.shiftKey ? SKIP_SECONDS * 3 : SKIP_SECONDS)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, restart, onClose, skip, settingsOpen])

  // ---- phone remotes: report what is happening, and obey their buttons
  useEffect(() => {
    const shown = phase === 'playing' || phase === 'paused' || phase === 'results' ? phase : 'idle'
    const current = player.current
    window.utabako.reportStage?.({ phase: shown, music: backing, guide, key, time: Math.max((current?.time ?? 0) - (current?.start ?? 0), 0), duration: current?.length ?? 0, wait: shown === 'playing' || shown === 'paused' ? wait : null })
  }, [phase, backing, guide, key, beat, wait])
  useEffect(() => () => window.utabako.reportStage?.({ phase: 'idle', music: stored('backingVolume', 1), guide: stored('guideVolume', 0), key: 0, time: 0, duration: 0 }), [])
  // Remotes count the seconds themselves; a report every few seconds keeps them from drifting.
  useEffect(() => {
    if (phase !== 'playing') return
    const timer = setInterval(() => setBeat((count) => count + 1), 5000)
    return () => clearInterval(timer)
  }, [phase])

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
    else if (command === 'seekBack') skip(-SKIP_SECONDS)
    else if (command === 'seekForward') skip(SKIP_SECONDS)
    else if (command === 'skipWait') skipWait()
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
  const showControls = controlsShown || phase === 'paused' || settingsOpen

  return (
    <div className={`stage phase-${phase} ${showControls ? 'controls-shown' : 'controls-hidden'}`}>
      {/* Efficiency mode shows the cover in place of the video, unless asked to keep it: decoding a video is heavy work. */}
      {media.video && look.stage.video ? (
        <video ref={video} className="backdrop" src={media.video} muted playsInline preload="auto" />
      ) : (
        <div className="backdrop plain" style={media.cover ? { backgroundImage: `url(${media.cover})` } : undefined} />
      )}
      {/* A song with no video of its own is sung under the stars. */}
      {!media.video && look.stage.stars && phase !== 'results' && <StageStars energy={micLevel} />}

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
            {recording && !phoneMic && phase !== 'results' && (
              <span className="rec-tag" title={t('stage.recordingHint')}>
                <i aria-hidden="true" />
                {t('stage.recording')}
              </span>
            )}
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
        {/* The line is also the scrubber: click anywhere on it, or drag along it. */}
        <div
          ref={scrubBar}
          className="progress"
          role="slider"
          aria-label={t('stage.position')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          tabIndex={-1}
          onPointerDown={onScrubStart}
          onPointerMove={onScrubMove}
          onPointerUp={onScrubEnd}
          onPointerCancel={onScrubCancel}
        >
          <div className="progress-track">
            {sungParts.map((part) => (
              <i key={part.from} className="progress-sung" style={{ left: `${part.from * 100}%`, width: `${(part.to - part.from) * 100}%` }} />
            ))}
            <div ref={progressBar} className="progress-fill" />
          </div>
          <span ref={scrubTime} className="scrub-time" aria-hidden="true" />
        </div>
        <div className="controls">
          <button className="icon round" onClick={toggle} title="Play or pause (Space)" aria-label={t(phase === 'paused' ? 'stage.resume' : 'stage.pause')}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              {phase === 'paused' ? <path d="M4.5 2.4v11.2a.6.6 0 0 0 .92.5l8.6-5.6a.6.6 0 0 0 0-1l-8.6-5.6a.6.6 0 0 0-.92.5z" /> : <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />}
            </svg>
          </button>
          <button className="skip back" onClick={() => skip(-SKIP_SECONDS)} title={`${t('stage.back10')} (←)`} aria-label={t('stage.back10')}>
            <SkipIcon back />
          </button>
          <button className="skip forward" onClick={() => skip(SKIP_SECONDS)} title={`${t('stage.forward10')} (→)`} aria-label={t('stage.forward10')}>
            <SkipIcon />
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
          <label className="slider delay" title="Raise this if notes you sing on time are marked late (Bluetooth speakers, TVs)">
            {t('stage.micDelay', { ms: micDelay })}
            <input type="range" min="0" max="500" step="5" value={micDelay} onChange={(event) => changeMicDelay(Number(event.target.value))} />
          </label>
          <div className="mic-level" title="Microphone level">
            <MicIcon />
            <div className="mic-meter">
              <div ref={micMeter} />
            </div>
          </div>
          <button className="icon tool" data-quick-settings aria-label={t('stage.settings')} title={t('stage.settings')} aria-expanded={settingsOpen} onClick={() => setSettingsOpen((open) => !open)}>
            <GearIcon />
          </button>
          <button className="ghost" onClick={onClose} title="Leave (Esc)">
            {t('stage.exit')}
          </button>
        </div>
      </footer>

      {wait && (phase === 'playing' || phase === 'paused') && (
        <button className="skip-wait" onClick={skipWait}>
          {t(wait === 'intro' ? 'stage.skipIntro' : 'stage.skipInterlude')}
          <SkipIcon plain />
        </button>
      )}

      {settingsOpen && phase !== 'results' && <QuickSettings
          scoring={mode}
          running={runMode}
          micDelay={micDelay}
          onMicDelay={changeMicDelay}
          opening={whole ? 0 : (song.manifest.span?.start ?? 0)}
          onWhole={() => {
            player.current?.setSpan()
            setWhole(true)
            restart()
          }}
          onClose={closeSettings}
        />}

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
      {skipped && (
        <div key={skipped.id} className={`skip-flash ${skipped.by < 0 ? 'back' : 'forward'}`} onAnimationEnd={() => setSkipped(null)} aria-hidden="true">
          <SkipIcon back={skipped.by < 0} plain />
          <b>{t('stage.skipped', { n: Math.abs(skipped.by) })}</b>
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
