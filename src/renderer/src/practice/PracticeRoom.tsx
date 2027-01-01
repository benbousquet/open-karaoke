import { buildAtoms } from '@shared/atoms'
import { AUTO_DELAY_KEY } from '@shared/autoDelay'
import { voiceLagSeconds } from '@shared/coverMix'
import { t } from '@shared/i18n'
import { buildPages } from '@shared/pages'
import { MIN_COVER_PEAK } from '@shared/performance'
import {
  attemptWindow,
  compareAttempts,
  countInAt,
  growPart,
  judgeAttempt,
  lineNear,
  markedPart,
  notesIn,
  nudgePart,
  partKey,
  partOfLines,
  progressOf,
  stepPart,
  type AttemptReport,
  type NoteVerdict,
  type Part,
  type Sample,
} from '@shared/practice'
import { judgeFrame, ScoreKeeper } from '@shared/scoring'
import { stepTempo, TEMPO_PERCENTS, toSlowed, voiceCue, type TempoPercent } from '@shared/tempo'
import { formatDuration, MAX_KEY_SHIFT, type LoadedSong, type LyricLine } from '@shared/types'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadMicDelay } from '../audio/calibrate'
import { Microphone } from '../audio/mic'
import { loadMicDevices, MIC_CHANGED } from '../audio/micDevice'
import { followOutput } from '../audio/output'
import { SongPlayer } from '../audio/player'
import { coversOn, VoiceRecorder, type Take } from '../audio/recorder'
import { MicIcon, PauseIcon, PlayIcon } from '../icons'
import { Mascot } from '../Mascot'
import { PitchLane, type TrailPoint } from '../stage/PitchLane'
import { startHeartbeat } from '../stage/heartbeat'

/**
 * `idle`: nothing has been sung at this part yet. `attempt`: the part is being
 * sung (or counted in). `review`: an attempt is on the pitch map, standing
 * still. `replay`: a take, or the original singer, is being played back.
 */
type Phase = 'loading' | 'idle' | 'attempt' | 'review' | 'replay' | 'error'

/** What is heard when a take is played back: the voice with the music, the voice alone, or the original singer. */
type ReplaySource = 'mix' | 'voice' | 'original'
const REPLAY_SOURCES: ReplaySource[] = ['mix', 'voice', 'original']

/** One try at a part. Kept in memory only: it is gone when the page is closed. */
interface Attempt {
  id: number
  partKey: string
  report: AttemptReport
  /** The scorer as it stood at the end: the pitch map fills its bars from this. */
  keeper: ScoreKeeper
  /** The voice's line, as it was drawn. */
  trail: TrailPoint[]
  /** The voice as recorded; null when recording is switched off, or once newer takes have pushed it out. */
  take: Take | null
  tempo: TempoPercent
  key: number
  micDelayMs: number
  delayLearned: boolean
}

/** The attempt being sung now. */
interface Live {
  keeper: ScoreKeeper
  samples: Sample[]
  trail: TrailPoint[]
  window: { from: number; until: number }
  part: Part
}

/** The count-ins on offer, in seconds. */
const COUNT_INS = [0, 2, 4] as const
/** When looping, the music comes in at least this early, so there is a breath between attempts. */
const LOOP_BREATH = 1.5
/** A replay starts this long before the part, in real seconds. */
const REPLAY_LEAD = 0.6
/** The recordings of this many of the latest takes are kept; older takes keep their numbers and their pitch line. */
const TAKES_KEPT = 8
/** Nudging an edge of the part moves it this far, in seconds. */
const NUDGE = 0.5
/** The original singer is at least this loud when listened to on purpose. */
const LISTEN_VOLUME = 0.85

function stored(key: string, fallback: number): number {
  const value = Number(localStorage.getItem(key))
  return localStorage.getItem(key) != null && Number.isFinite(value) ? value : fallback
}

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value))
const lineText = (line: LyricLine): string => line.words.map((word) => word.text).join('')

interface Props {
  song: LoadedSong
  /** Choose another song. */
  onClose(): void
}

/**
 * The practice room: one song, one part of it at a time.
 *
 * It is the singing screen's machinery (the same player, microphones, scorer,
 * pitch map and voice recorder) with tools around it: choose a part, loop
 * it, slow it down, and after each attempt see what went right and hear it
 * back. Nothing sung here is kept once the page is closed, and nothing goes
 * to the history or the score boards.
 */
export function PracticeRoom({ song, onClose }: Props) {
  const { manifest, lyrics } = song
  const lines = lyrics.lines
  // A private copy of the melody: a key change moves these notes, and the song as loaded must not move.
  const melody = useMemo(() => ({ ...song.melody, notes: song.melody.notes.map((note) => ({ ...note })) }), [song])
  const pages = useMemo(() => buildPages(song.melody.notes, lines), [song, lines])
  // The part of the recording that is the song.
  const bounds = useMemo(() => ({ start: manifest.span?.start ?? 0, end: manifest.span?.end ?? manifest.duration }), [manifest])

  const [phase, setPhaseState] = useState<Phase>('loading')
  const phaseNow = useRef<Phase>('loading')
  const setPhase = useCallback((next: Phase) => {
    phaseNow.current = next
    setPhaseState(next)
  }, [])
  const [error, setError] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [micReady, setMicReady] = useState<boolean | null>(null)
  const [recording, setRecording] = useState(false)

  const [part, setPartState] = useState<Part>(() => partOfLines(lines, 0, 0) ?? markedPart(lines, bounds.start, bounds.start + 15, bounds))
  const partNow = useRef(part)
  /** Where a range of lines chosen with Shift began. */
  const anchor = useRef(part.firstLine)
  const [loop, setLoop] = useState(() => localStorage.getItem('practiceLoop') !== '0')
  const loopNow = useRef(loop)
  loopNow.current = loop
  const [countIn, setCountIn] = useState(() => stored('practiceCountIn', 2))
  const countInNow = useRef(countIn)
  countInNow.current = countIn
  const [guide, setGuide] = useState(() => stored('practiceGuide', 0.5))
  const [backing, setBacking] = useState(() => stored('practiceBacking', 1))
  const volumes = useRef({ guide, backing })
  volumes.current = { guide, backing }
  const [source, setSource] = useState<ReplaySource>('mix')

  // The key and speed asked for (shown at once), and the ones that are sounding.
  const [key, setKey] = useState(0)
  const [tempo, setTempo] = useState<TempoPercent>(100)
  const wanted = useRef<{ key: number; tempo: TempoPercent }>({ key: 0, tempo: 100 })
  const sounding = useRef<{ key: number; tempo: TempoPercent }>({ key: 0, tempo: 100 })
  const soundWork = useRef<Promise<void> | null>(null)
  const [busy, setBusy] = useState(false)
  const [soundFailed, setSoundFailed] = useState<string | null>(null)

  const [attempts, setAttemptsState] = useState<Attempt[]>([])
  const attemptsNow = useRef<Attempt[]>([])
  const [selected, setSelectedState] = useState<number | null>(null)
  const selectedNow = useRef<number | null>(null)
  const setSelected = useCallback((id: number | null) => {
    selectedNow.current = id
    setSelectedState(id)
  }, [])
  /** An attempt in which nothing was heard is not a take; this says so until the next one. */
  const [unheard, setUnheard] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const countShown = useRef<number | null>(null)
  /** Which of the part's pages the still pitch map shows. */
  const [pageTurn, setPageTurn] = useState(0)
  const pageNow = useRef(0)
  pageNow.current = pageTurn

  const canvas = useRef<HTMLCanvasElement>(null)
  const micMeter = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const partLines = useRef<HTMLDivElement>(null)
  const lineList = useRef<HTMLOListElement>(null)
  const words = useRef<{ element: HTMLElement; from: number; to: number; state: string }[]>([])

  const context = useRef<AudioContext | null>(null)
  const player = useRef<SongPlayer | null>(null)
  const lane = useRef<PitchLane | null>(null)
  const mics = useRef<Microphone[]>([])
  const recorder = useRef<VoiceRecorder | null>(null)
  const live = useRef<Live | null>(null)
  const replaying = useRef<{ attempt: Attempt | null; until: number; voice: AudioBufferSourceNode | null } | null>(null)
  const nextId = useRef(1)
  const micDelay = useRef(loadMicDelay())
  /** An empty scorer, for drawing the notes when there is no attempt to show. */
  const blank = useMemo(() => new ScoreKeeper(melody.notes, 'hard'), [melody])
  /** Voice lines of takes sung in another key, moved to the key now sounding. */
  const moved = useRef(new WeakMap<Attempt, { by: number; trail: TrailPoint[] }>())

  const trailOf = useCallback((attempt: Attempt): TrailPoint[] => {
    const by = sounding.current.key - attempt.key
    if (by === 0) return attempt.trail
    const made = moved.current.get(attempt)
    if (made?.by === by) return made.trail
    const trail = attempt.trail.map((point) => ({ ...point, midi: point.midi + by }))
    moved.current.set(attempt, { by, trail })
    return trail
  }, [])

  /** The pages of the pitch map that the part's notes are on. */
  const partPages = useMemo(() => {
    const range = notesIn(song.melody.notes, part)
    return range ? pages.filter((page) => page.last >= range.first && page.first <= range.last) : []
  }, [pages, part, song])
  const partPagesNow = useRef(partPages)
  partPagesNow.current = partPages

  // ---- sound: volumes, and stopping whatever is going on

  const applyVolumes = useCallback((listen: ReplaySource | null) => {
    const current = player.current
    if (!current) return
    const { guide: guideVolume, backing: backingVolume } = volumes.current
    current.setBackingVolume(listen === 'voice' ? 0 : backingVolume)
    current.setGuideVolume(listen === 'original' ? Math.max(guideVolume, LISTEN_VOLUME) : listen ? 0 : guideVolume)
  }, [])

  /** Stop the music and any replayed voice. Leaves an attempt in progress unjudged. */
  const halt = useCallback(() => {
    const current = player.current
    const replayed = replaying.current
    if (replayed?.voice) {
      try {
        replayed.voice.stop()
      } catch {
        // already stopped
      }
      replayed.voice.disconnect()
    }
    replaying.current = null
    live.current = null
    current?.pause()
    applyVolumes(null)
    setPaused(false)
    countShown.current = null
    setCount(null)
    if (phaseNow.current === 'attempt' || phaseNow.current === 'replay') setPhase(selectedNow.current != null ? 'review' : 'idle')
  }, [applyVolumes, setPhase])

  // ---- attempts

  const finishAttempt = useRef<() => void>(() => undefined)

  const startAttempt = useCallback(() => {
    const current = player.current
    if (!current || soundWork.current || phaseNow.current === 'loading' || phaseNow.current === 'error') return
    halt()
    const chosen = partNow.current
    const lead = Math.max(countInNow.current, loopNow.current && attemptsNow.current.length > 0 ? LOOP_BREATH : 0)
    const window = attemptWindow(chosen, melody.notes, lead, current.rate, { start: current.start, end: current.end }, micDelay.current / 1000)
    live.current = { keeper: new ScoreKeeper(melody.notes, 'hard'), samples: [], trail: [], window, part: chosen }
    applyVolumes(null)
    current.seek(window.from)
    // Everything recorded before now belongs to an earlier attempt.
    recorder.current?.clear()
    current.play()
    setUnheard(false)
    setPhase('attempt')
  }, [halt, melody, applyVolumes, setPhase])

  finishAttempt.current = () => {
    const current = player.current
    const run = live.current
    if (!current || !run) return
    const range = notesIn(melody.notes, run.part)
    const inPart = lines.filter((line) => line.end > run.part.start && line.start < run.part.end)
    const report = judgeAttempt(melody.notes, range, (index) => run.keeper.share(index), run.samples, current.rate, inPart)
    live.current = null
    if (report.grade === 'silent') {
      // Nothing was heard: not a take. Say so, and (when looping) go round again.
      setUnheard(true)
    } else {
      const heard = recorder.current?.take() ?? null
      // A part can be a few seconds long, far shorter than a cover worth keeping: only silence is turned away.
      const take = heard && heard.peak >= MIN_COVER_PEAK ? heard : null
      const attempt: Attempt = {
        id: nextId.current++,
        partKey: partKey(run.part),
        report,
        keeper: run.keeper,
        trail: run.trail,
        take,
        tempo: sounding.current.tempo,
        key: sounding.current.key,
        micDelayMs: micDelay.current,
        delayLearned: localStorage.getItem(AUTO_DELAY_KEY) !== '0',
      }
      const all = [...attemptsNow.current, attempt]
      // Sound is the heavy part of a take: only the latest few keep theirs.
      const withSound = all.filter((each) => each.take)
      for (const old of withSound.slice(0, Math.max(withSound.length - TAKES_KEPT, 0))) old.take = null
      attemptsNow.current = all
      setAttemptsState(all)
      setSelected(attempt.id)
      setPageTurn(0)
    }
    if (loopNow.current) return startAttempt()
    current.pause()
    countShown.current = null
    setCount(null)
    setPhase(selectedNow.current != null ? 'review' : 'idle')
  }

  /** Play a take back (or, with no take, just the part) as `heard`. */
  const replay = useCallback(
    async (attempt: Attempt | null, heard: ReplaySource) => {
      const current = player.current
      const audio = context.current
      if (!current || !audio || phaseNow.current === 'loading' || phaseNow.current === 'error') return
      halt()
      // A take can only be heard at the speed and in the key it was sung in: go back to them first.
      if (attempt && (attempt.key !== sounding.current.key || attempt.tempo !== sounding.current.tempo)) await changeSound.current(attempt.key, attempt.tempo)
      if (player.current !== current || (attempt && (attempt.key !== sounding.current.key || attempt.tempo !== sounding.current.tempo))) return
      const chosen = partNow.current
      const from = Math.max(chosen.start - REPLAY_LEAD * current.rate, current.start)
      const until = attemptWindow(chosen, melody.notes, 0, current.rate, { start: current.start, end: current.end }).until
      applyVolumes(heard)
      current.seek(from)
      current.play()
      let voice: AudioBufferSourceNode | null = null
      const take = attempt?.take
      const started = current.segments[current.segments.length - 1]
      if (take && heard !== 'original' && started) {
        const buffer = audio.createBuffer(1, take.samples.length, take.sampleRate)
        buffer.copyToChannel(take.samples as Float32Array<ArrayBuffer>, 0)
        const lag = voiceLagSeconds({ micDelayMs: attempt.micDelayMs, outputLatencyMs: take.outputLatencyMs, sampleRate: take.sampleRate, learnedFromSinging: attempt.delayLearned })
        const cue = voiceCue(take.songStart, lag, started.offset)
        if (cue.skip < buffer.duration) {
          const gain = audio.createGain()
          // A quiet recording is turned up so it can be heard.
          gain.gain.value = take.peak > 0 ? Math.min(Math.max(0.8 / take.peak, 1), 8) : 1
          voice = audio.createBufferSource()
          voice.buffer = buffer
          voice.connect(gain).connect(audio.destination)
          voice.start(started.at + cue.wait, cue.skip)
        }
      }
      replaying.current = { attempt, until, voice }
      setPhase('replay')
    },
    [halt, melody, applyVolumes, setPhase],
  )

  // ---- choosing the part

  const choosePart = useCallback(
    (next: Part) => {
      if (partKey(next) === partKey(partNow.current) && next.marked === partNow.current.marked) return
      halt()
      partNow.current = next
      setPartState(next)
      setPageTurn(0)
      setUnheard(false)
      // The latest take of this part, if it has been tried before, is shown again.
      const earlier = attemptsNow.current.filter((attempt) => attempt.partKey === partKey(next))
      const latest = earlier[earlier.length - 1] ?? null
      setSelected(latest?.id ?? null)
      setPhase(latest ? 'review' : 'idle')
    },
    [halt, setSelected, setPhase],
  )

  const chooseLine = useCallback(
    (index: number, extend: boolean) => {
      const next = partOfLines(lines, extend && anchor.current >= 0 ? anchor.current : index, index)
      if (!next) return
      if (!extend) anchor.current = index
      choosePart(next)
    },
    [lines, choosePart],
  )

  const step = useCallback(
    (by: number) => {
      const next = stepPart(lines, partNow.current, by)
      anchor.current = next.firstLine
      choosePart(next)
    },
    [lines, choosePart],
  )

  // ---- key and speed

  const restartRecorder = useCallback(async () => {
    recorder.current?.close()
    recorder.current = null
    setRecording(false)
    const current = player.current
    const audio = context.current
    if (!current || !audio || mics.current.length === 0 || !coversOn()) return
    try {
      // The recording is laid on the clock of the audio in hand, which for slowed music is longer than the song.
      const made = await VoiceRecorder.start(audio, current.segments, toSlowed(current.duration, current.rate))
      if (player.current !== current || recorder.current) return made.close()
      recorder.current = made
      for (const mic of mics.current) made.listenTo(mic.source)
      setRecording(true)
    } catch (reason) {
      console.error('Could not start recording the voice:', reason)
    }
  }, [])

  /**
   * Change the key, the speed, or both. The new sound takes a moment to make;
   * pressing again meanwhile is fine, and only what was asked for last is switched to.
   */
  const changeSound = useRef<(key: number, tempo: TempoPercent) => Promise<void>>(async () => undefined)
  changeSound.current = (nextKey, nextTempo) => {
    const to = { key: Math.max(-MAX_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(nextKey))), tempo: nextTempo }
    wanted.current = to
    setKey(to.key)
    setTempo(to.tempo)
    setSoundFailed(null)
    if (soundWork.current) return soundWork.current
    const same = () => wanted.current.key === sounding.current.key && wanted.current.tempo === sounding.current.tempo
    if (same()) return Promise.resolve()
    const follow = async () => {
      const current = player.current
      while (current && player.current === current && !same()) {
        const target = { ...wanted.current }
        try {
          const audio = await current.fetchKeyed(await window.utabako.songInKey(manifest.id, target.key, target.tempo))
          if (player.current !== current) return
          if (wanted.current.key !== target.key || wanted.current.tempo !== target.tempo) continue
          // What was being sung was in the old key, at the old speed.
          halt()
          current.swap(audio, target.tempo / 100)
          for (const note of melody.notes) note.p += target.key - sounding.current.key
          sounding.current = target
          lane.current?.rekey()
          await restartRecorder()
        } catch (reason) {
          console.error('Could not change the key or speed:', reason)
          if (player.current !== current) return
          const failed = wanted.current.tempo !== sounding.current.tempo ? 'practice.tempoFailed' : 'stage.keyFailed'
          wanted.current = { ...sounding.current }
          setKey(sounding.current.key)
          setTempo(sounding.current.tempo)
          setSoundFailed(t(failed))
        }
      }
    }
    setBusy(true)
    soundWork.current = follow().finally(() => {
      soundWork.current = null
      setBusy(false)
    })
    return soundWork.current
  }
  useEffect(() => {
    if (!soundFailed) return
    const timer = setTimeout(() => setSoundFailed(null), 4000)
    return () => clearTimeout(timer)
  }, [soundFailed])

  // ---- set-up: audio, microphones, and the per-frame loop
  useEffect(() => {
    let cancelled = false
    let stopBeat = () => {}
    const audio = new AudioContext({ latencyHint: 'interactive' })
    context.current = audio
    const unfollowOutput = followOutput(audio)
    const panel = new PitchLane(canvas.current!, melody, lines)
    lane.current = panel
    const onResize = () => panel.resize()
    window.addEventListener('resize', onResize)

    const openMics = async () => {
      const chosen = loadMicDevices()
      const opened = await Promise.all((chosen.length ? chosen : ['']).map((id) => Microphone.open(audio, id).catch(() => null)))
      return opened.filter((mic): mic is Microphone => mic != null)
    }

    const tick = (() => {
      let last = performance.now()
      return (now: number) => {
        const current = player.current
        if (!current) return
        const dt = Math.min((now - last) / 1000, 0.1)
        last = now
        const rate = current.rate
        const time = current.heardTime
        const chosen = partNow.current
        const state = phaseNow.current
        const readings = mics.current.map((mic) => mic.read())
        const level = Math.max(...mics.current.map((mic) => mic.level), 0)
        if (micMeter.current) micMeter.current.style.transform = `scaleX(${level})`

        const run = live.current
        const replayed = replaying.current
        const shownId = selectedNow.current
        const shown = shownId == null ? null : (attemptsNow.current.find((attempt) => attempt.id === shownId) ?? null)
        let running = false
        if (state === 'attempt' && run) {
          running = true
          // What the microphone hears now was sung a moment ago; at a slower speed that moment is less of the song.
          const sungAt = time - (micDelay.current / 1000) * rate
          // Of several microphones, the voice nearest the note is the one followed.
          let sung: number | null = null
          let best = -1
          const aimed = run.keeper.noteAt(sungAt)
          for (const midi of readings) {
            if (midi == null) continue
            const credit = aimed >= 0 ? judgeFrame(midi, melody.notes[aimed].p, 'hard') : 0
            if (credit > best) {
              best = credit
              sung = midi
            }
          }
          if (current.playing) {
            // The count-in is not judged: only what is sung from the part's start on.
            const credit = sungAt >= chosen.start - 0.2 ? run.keeper.update(sungAt, dt * rate, sung) : null
            if (sung != null) {
              run.samples.push({ at: sungAt, midi: sung, dt: dt * rate })
              run.trail.push({ time, midi: sung, credit: credit ?? -1, voice: 0 })
            }
          }
          const counting = countInAt(time, chosen.start, rate, countInNow.current)
          if (counting !== countShown.current) setCount((countShown.current = counting))
          // While counting in, the last attempt stays on the map to be looked at.
          if (time < chosen.start - 0.05 && shown) panel.draw(time, shown.keeper, trailOf(shown), [sung], false, [], { range: chosen, marks: shown.report.notes, review: true })
          else panel.draw(time, run.keeper, run.trail, [sung], false, [], { range: chosen })
          if (current.playing && time >= run.window.until) finishAttempt.current()
        } else if (state === 'replay' && replayed) {
          running = true
          const taken = replayed.attempt
          if (taken) {
            // The pitch that was being sung at this moment of the take.
            const trail = trailOf(taken)
            let at = -1
            for (let index = trail.length - 1; index >= 0; index--) {
              if (trail[index].time <= time) {
                at = index
                break
              }
            }
            const sung = at >= 0 && time - trail[at].time < 0.12 ? trail[at].midi : null
            panel.draw(time, taken.keeper, trail, [sung], false, [], { range: chosen, marks: taken.report.notes })
          } else panel.draw(time, blank, [], [], false, [], { range: chosen })
          if (!current.playing || time >= replayed.until) halt()
        } else {
          // Standing still: the chosen take, or the part's notes waiting to be sung.
          const page = partPagesNow.current[Math.min(pageNow.current, partPagesNow.current.length - 1)]
          const at = page ? page.lastNoteEnd - 0.01 : chosen.start
          if (shown) panel.draw(at, shown.keeper, trailOf(shown), [], false, [], { range: chosen, marks: shown.report.notes, review: true, still: true })
          else panel.draw(at, blank, [], [], false, [], { range: chosen, still: true })
        }

        // The words light as they go by; standing still, none are lit.
        for (const word of words.current) {
          const next = !running ? '' : time >= word.to ? 'sung' : time >= word.from ? 'now' : ''
          if (next !== word.state) word.element.dataset.state = word.state = next
        }
        if (playhead.current) {
          playhead.current.hidden = !running
          playhead.current.style.left = `${(Math.min(Math.max((time - current.start) / Math.max(current.length, 1), 0), 1) * 100).toFixed(3)}%`
        }
        if (clock.current) clock.current.textContent = running ? formatDuration(Math.max(time - current.start, 0)) : ''
      }
    })()

    const start = async () => {
      const loaded = await SongPlayer.load(audio, song.media)
      if (manifest.span) loaded.setSpan(manifest.span.start, manifest.span.end)
      if (cancelled) return loaded.dispose()
      player.current = loaded
      loaded.setBackingVolume(volumes.current.backing)
      loaded.setGuideVolume(volumes.current.guide)
      // The song running out under an attempt ends the attempt.
      loaded.onEnded = () => (phaseNow.current === 'attempt' && live.current ? finishAttempt.current() : halt())
      setPhase('idle')
      stopBeat = startHeartbeat(tick)

      const allowed = await window.utabako.allowMicrophone().catch(() => false)
      const opened = allowed ? await openMics() : []
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics.current = opened
      setMicReady(opened.length > 0)
      await restartRecorder()
    }

    const switchMic = async () => {
      mics.current.forEach((mic) => mic.close())
      mics.current = []
      const opened = await openMics()
      if (cancelled) return opened.forEach((mic) => mic.close())
      mics.current = opened
      setMicReady(opened.length > 0)
      await restartRecorder()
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
      window.removeEventListener('resize', onResize)
      window.removeEventListener(MIC_CHANGED, switchMic)
      try {
        replaying.current?.voice?.stop()
      } catch {
        // already stopped
      }
      replaying.current = null
      live.current = null
      player.current?.dispose()
      player.current = null
      mics.current.forEach((mic) => mic.close())
      mics.current = []
      recorder.current?.close()
      recorder.current = null
      unfollowOutput()
      void audio.close()
      context.current = null
    }
  }, [song, melody, lines, manifest, blank, halt, restartRecorder, setPhase, trailOf])

  // The words of the part, found again whenever the part changes.
  useLayoutEffect(() => {
    words.current = [...(partLines.current?.querySelectorAll<HTMLElement>('[data-from]') ?? [])].map((element) => ({ element, from: Number(element.dataset.from), to: Number(element.dataset.to), state: '' }))
    lane.current?.resize()
  }, [part, selected, attempts])
  // Keep the chosen lines in sight in the list.
  useEffect(() => {
    lineList.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [part])

  // ---- controls

  const toggle = useCallback(() => {
    const current = player.current
    if (!current) return
    if (phaseNow.current === 'replay') return halt()
    if (phaseNow.current !== 'attempt') return startAttempt()
    if (current.playing) current.pause()
    else current.play()
    setPaused(!current.playing)
  }, [halt, startAttempt])

  const changeGuide = (value: number) => {
    setGuide(value)
    localStorage.setItem('practiceGuide', String(value))
    volumes.current.guide = value
    if (phaseNow.current !== 'replay') applyVolumes(null)
  }
  const changeBacking = (value: number) => {
    setBacking(value)
    localStorage.setItem('practiceBacking', String(value))
    volumes.current.backing = value
    if (phaseNow.current !== 'replay') applyVolumes(null)
  }
  const changeLoop = useCallback((on: boolean) => {
    setLoop(on)
    localStorage.setItem('practiceLoop', on ? '1' : '0')
  }, [])
  const changeCountIn = (seconds: number) => {
    setCountIn(seconds)
    localStorage.setItem('practiceCountIn', String(seconds))
  }

  const shown = selected == null ? null : (attempts.find((attempt) => attempt.id === selected) ?? null)
  const ofPart = useMemo(() => attempts.filter((attempt) => attempt.partKey === partKey(part)), [attempts, part])
  const shownAt = shown ? ofPart.indexOf(shown) : -1
  const before = shownAt > 0 ? ofPart[shownAt - 1] : null
  const change = shown && before ? compareAttempts(before.report, shown.report) : null
  const progress = progressOf(ofPart.map((attempt) => attempt.report))
  const hearBack = useCallback(() => {
    const id = selectedNow.current
    const attempt = id == null ? null : (attemptsNow.current.find((each) => each.id === id) ?? null)
    // With no recording to play, the take is shown against the original singer.
    if (attempt) void replay(attempt, attempt.take ? source : 'original')
  }, [replay, source])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || event.metaKey || event.ctrlKey) return
      const onButton = target instanceof HTMLButtonElement
      const bounds = player.current ? { start: player.current.start, end: player.current.end } : null
      if (event.code === 'Space' || event.key === 'Enter') {
        // A focused button does its own thing with these keys.
        if (onButton) return
        event.preventDefault()
        if (event.key === 'Enter') startAttempt()
        else toggle()
      } else if (event.key === 'r' || event.key === 'R') startAttempt()
      else if (event.key === 'Escape') {
        if (phaseNow.current === 'attempt' || phaseNow.current === 'replay') halt()
        else onClose()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        const by = event.key === 'ArrowLeft' ? -1 : 1
        if (event.altKey && bounds) choosePart(nudgePart(lines, partNow.current, event.shiftKey ? 'end' : 'start', by * NUDGE, bounds))
        else if (event.shiftKey) choosePart(growPart(lines, partNow.current, by))
        else step(by)
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault()
        setPageTurn((now) => Math.min(Math.max(now + (event.key === 'PageUp' ? -1 : 1), 0), Math.max(partPagesNow.current.length - 1, 0)))
      } else if (event.key === 'l' || event.key === 'L') changeLoop(!loopNow.current)
      else if (event.key === 'h' || event.key === 'H') hearBack()
      else if (event.key === 'o' || event.key === 'O') void replay(null, 'original')
      else if (event.key === '-' || event.key === '_') void changeSound.current(wanted.current.key, stepTempo(wanted.current.tempo, -1))
      else if (event.key === '=' || event.key === '+') void changeSound.current(wanted.current.key, stepTempo(wanted.current.tempo, 1))
      else if (event.key === '[') void changeSound.current(wanted.current.key - 1, wanted.current.tempo)
      else if (event.key === ']') void changeSound.current(wanted.current.key + 1, wanted.current.tempo)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [startAttempt, toggle, halt, onClose, choosePart, step, lines, changeLoop, hearBack, replay])

  // ---- the strip of the whole song: click a line, or drag to mark a part
  const strip = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; at: number; marking: boolean } | null>(null)
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null)
  const length = Math.max(bounds.end - bounds.start, 1)
  const share = (seconds: number) => Math.min(Math.max((seconds - bounds.start) / length, 0), 1)
  const timeAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return bounds.start + Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1) * length
  }
  const onStripDown = (event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, at: timeAt(event), marking: false }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // some pointers cannot be captured; dragging still works while over the strip
    }
  }
  const onStripMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const held = drag.current
    if (!held) return
    if (!held.marking && Math.abs(event.clientX - held.x) < 5) return
    held.marking = true
    const to = timeAt(event)
    setDraft({ from: Math.min(held.at, to), to: Math.max(held.at, to) })
  }
  const onStripUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const held = drag.current
    drag.current = null
    setDraft(null)
    if (!held) return
    if (held.marking) choosePart(markedPart(lines, held.at, timeAt(event), bounds))
    else {
      const near = lineNear(lines, held.at)
      if (near >= 0) chooseLine(near, event.shiftKey)
    }
  }

  // ---- what the feedback says, in words
  const report = shown?.report ?? null
  const cents = report?.pitch ? Math.round(Math.abs(report.pitch.offset) * 100) : 0
  const troubled = report ? report.words.filter((word) => word.verdict !== 'hit') : []
  const verdictAt = useMemo(() => {
    const marks = report?.words ?? []
    return (time: number): NoteVerdict | null => {
      let found: NoteVerdict | null = null
      for (const mark of marks) {
        if (mark.t <= time + 0.001) found = mark.verdict
        else break
      }
      return marks.length && marks[0].t <= time + 0.001 ? found : null
    }
  }, [report])
  const shownLines = part.firstLine >= 0 ? lines.slice(part.firstLine, part.lastLine + 1) : []
  const singing = phase === 'attempt'
  const canPlay = phase !== 'loading' && phase !== 'error'
  const partName =
    part.firstLine < 0 || part.marked
      ? t('practice.part.marked', { from: formatDuration(part.start - bounds.start), to: formatDuration(part.end - bounds.start) })
      : part.firstLine === part.lastLine
        ? t('practice.part.line', { n: part.firstLine + 1, of: lines.length })
        : t('practice.part.lines', { from: part.firstLine + 1, to: part.lastLine + 1, of: lines.length })

  return (
    <div className="practice-room" data-phase={phase}>
      <header className="practice-top">
        <button className="ghost" onClick={onClose}>
          ‹ {t('practice.songs')}
        </button>
        <div className="practice-title">
          <strong>{manifest.title}</strong>
          {manifest.artist && <span>{manifest.artist}</span>}
        </div>
        <span className="spacer" />
        {recording ? (
          <span className="rec-tag" title={t('practice.recordingHint')}>
            <i aria-hidden="true" />
            {t('stage.recording')}
          </span>
        ) : (
          micReady && !coversOn() && <span className="practice-norec">{t('practice.recordingOff')}</span>
        )}
        <div className="mic-level" title={t('practice.micLevel')}>
          <MicIcon />
          <div className="mic-meter">
            <div ref={micMeter} />
          </div>
        </div>
      </header>

      {/* Every line of the song: click one to work on it, Shift-click to take in the lines between. */}
      <nav className="practice-lines" aria-label={t('practice.lines')}>
        <h2>{t('practice.lines')}</h2>
        {lines.length === 0 ? (
          <p className="practice-hint">{t('practice.noLines')}</p>
        ) : (
          <ol ref={lineList}>
            {lines.map((line, index) => (
              <li key={index}>
                <button aria-pressed={index >= part.firstLine && index <= part.lastLine} onClick={(event) => chooseLine(index, event.shiftKey)}>
                  <time>{formatDuration(line.start - bounds.start)}</time>
                  <span>{lineText(line)}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className="practice-hint">{t('practice.linesHint')}</p>
      </nav>

      <main className="practice-main">
        <section className="practice-map" aria-label={t('practice.map')}>
          <canvas ref={canvas} />
          {count != null && singing && (
            <div className="practice-count" key={count} aria-hidden="true">
              {count}
            </div>
          )}
          {micReady === false && <div className="practice-map-note">{t('practice.noMic')}</div>}
          {manifest.noteCount === 0 && <div className="practice-map-note">{t('stage.noMelody')}</div>}
          {!singing && phase !== 'replay' && partPages.length > 1 && (
            <div className="practice-pages">
              <button className="icon tool" disabled={pageTurn <= 0} aria-label={t('practice.pagePrev')} title={`${t('practice.pagePrev')} (Page Up)`} onClick={() => setPageTurn((now) => Math.max(now - 1, 0))}>
                ‹
              </button>
              <span>
                {Math.min(pageTurn, partPages.length - 1) + 1} / {partPages.length}
              </span>
              <button className="icon tool" disabled={pageTurn >= partPages.length - 1} aria-label={t('practice.pageNext')} title={`${t('practice.pageNext')} (Page Down)`} onClick={() => setPageTurn((now) => Math.min(now + 1, partPages.length - 1))}>
                ›
              </button>
            </div>
          )}
          {paused && singing && <div className="practice-map-note">{t('stage.paused')}</div>}
        </section>

        {shown && (
          <ul className="practice-legend" aria-label={t('practice.legend')}>
            <li data-kind="sharp">{t('practice.verdict.sharp')}</li>
            <li data-kind="flat">{t('practice.verdict.flat')}</li>
            <li data-kind="missed">{t('practice.verdict.missed')}</li>
            <li data-kind="early">{t('practice.legend.early')}</li>
            <li data-kind="late">{t('practice.legend.late')}</li>
          </ul>
        )}

        <div className="practice-words" ref={partLines} lang={lyrics.language ?? undefined}>
          {shownLines.length === 0 && <p className="practice-hint">{t('practice.noWords')}</p>}
          {shownLines.map((line, index) => (
            <p key={`${part.firstLine}-${index}`}>
              {buildAtoms(line).map((atom, at) => {
                const verdict = singing ? null : verdictAt(atom.t)
                return (
                  <span key={at} data-from={atom.t} data-to={atom.t + atom.d} data-verdict={verdict && verdict !== 'hit' ? verdict : undefined}>
                    {atom.ruby ? (
                      <ruby>
                        {atom.text}
                        <rt>{atom.ruby}</rt>
                      </ruby>
                    ) : (
                      atom.text
                    )}
                  </span>
                )
              })}
            </p>
          ))}
        </div>

        {/* The whole song, with where the singing is. Click to choose a line; drag to mark any stretch. */}
        <div className="practice-strip-row">
          <div ref={strip} className="practice-strip" title={t('practice.stripHint')} onPointerDown={onStripDown} onPointerMove={onStripMove} onPointerUp={onStripUp} onPointerCancel={() => ((drag.current = null), setDraft(null))}>
            {lines.map((line, index) => (
              <i key={index} className="practice-strip-line" style={{ left: `${share(line.start) * 100}%`, width: `${(share(line.end) - share(line.start)) * 100}%` }} />
            ))}
            <i className="practice-strip-part" style={{ left: `${share(part.start) * 100}%`, width: `${(share(part.end) - share(part.start)) * 100}%` }} />
            {draft && <i className="practice-strip-draft" style={{ left: `${share(draft.from) * 100}%`, width: `${(share(draft.to) - share(draft.from)) * 100}%` }} />}
            <i ref={playhead} className="practice-strip-head" hidden />
          </div>
          <span ref={clock} className="practice-clock" />
        </div>

        <div className="practice-transport">
          <button className="secondary" disabled={!canPlay} onClick={() => step(-1)} title={`${t('practice.prevLine')} (←)`}>
            ‹ {t('practice.prevLine')}
          </button>
          <button className="primary big" disabled={!canPlay || busy} onClick={startAttempt} title={`${t('practice.again')} (Enter)`}>
            {t(attempts.length > 0 || singing ? 'practice.again' : 'practice.start')}
          </button>
          <button className="icon round" disabled={!canPlay} onClick={toggle} aria-label={t(singing && !paused ? 'stage.pause' : phase === 'replay' ? 'practice.stop' : 'stage.resume')} title={`${t(singing && !paused ? 'stage.pause' : phase === 'replay' ? 'practice.stop' : 'stage.resume')} (Space)`}>
            {(singing && !paused) || phase === 'replay' ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button className="secondary" disabled={!canPlay} onClick={() => step(1)} title={`${t('practice.nextLine')} (→)`}>
            {t('practice.nextLine')} ›
          </button>
          <span className="practice-part-name" aria-live="polite">
            {partName}
          </span>
          <span className="spacer" />
          <button className="secondary" disabled={!canPlay || lines.length === 0} onClick={() => choosePart(growPart(lines, part, -1))} title={`${t('practice.shorter')} (Shift ←)`} aria-label={t('practice.shorter')}>
            −
          </button>
          <button className="secondary" disabled={!canPlay || lines.length === 0} onClick={() => choosePart(growPart(lines, part, 1))} title={`${t('practice.longer')} (Shift →)`} aria-label={t('practice.longer')}>
            +
          </button>
          <button className="secondary" role="switch" aria-checked={loop} onClick={() => changeLoop(!loop)} title={`${t('practice.loopHint')} (L)`}>
            {t('practice.loop')}
          </button>
          <button className="secondary" disabled={!canPlay || !song.media.vocals} onClick={() => void replay(null, 'original')} title={`${t('practice.listenHint')} (O)`}>
            {t('practice.listen')}
          </button>
        </div>

        <div className="practice-tools">
          <div className="practice-tool">
            <span id="practice-speed">{t('practice.speed')}</span>
            <div className="cover-seg" role="group" aria-labelledby="practice-speed">
              {TEMPO_PERCENTS.map((percent) => (
                <button key={percent} aria-pressed={tempo === percent} onClick={() => void changeSound.current(wanted.current.key, percent)}>
                  {percent}%
                </button>
              ))}
            </div>
          </div>
          <div className="practice-tool key-control">
            <span>{t('stage.key')}</span>
            <button className="icon tool" aria-label={`${t('stage.key')} −1`} disabled={key <= -MAX_KEY_SHIFT} onClick={() => void changeSound.current(wanted.current.key - 1, wanted.current.tempo)}>
              −
            </button>
            <output>{signed(key)}</output>
            <button className="icon tool" aria-label={`${t('stage.key')} +1`} disabled={key >= MAX_KEY_SHIFT} onClick={() => void changeSound.current(wanted.current.key + 1, wanted.current.tempo)}>
              +
            </button>
          </div>
          <div className="practice-tool">
            <span id="practice-countin">{t('practice.countIn')}</span>
            <div className="cover-seg" role="group" aria-labelledby="practice-countin">
              {COUNT_INS.map((seconds) => (
                <button key={seconds} aria-pressed={countIn === seconds} onClick={() => changeCountIn(seconds)}>
                  {seconds === 0 ? t('practice.countIn.off') : t('practice.countIn.seconds', { n: seconds })}
                </button>
              ))}
            </div>
          </div>
          <label className="practice-tool slider">
            {t('stage.guide')}
            <input type="range" min="0" max="1" step="0.05" value={guide} disabled={!song.media.vocals} onChange={(event) => changeGuide(Number(event.target.value))} />
          </label>
          <label className="practice-tool slider">
            {t('stage.music')}
            <input type="range" min="0" max="1" step="0.05" value={backing} onChange={(event) => changeBacking(Number(event.target.value))} />
          </label>
        </div>
      </main>

      <aside className="practice-feedback" aria-label={t('practice.feedback')}>
        {!report && (
          <div className="practice-waiting">
            <Mascot pose={unheard ? 'unplugged' : 'listen'} size={96} />
            <p>{t(unheard ? 'practice.unheard' : 'practice.waiting')}</p>
            <p className="practice-hint">{t('practice.keys')}</p>
          </div>
        )}
        {report && shown && (
          <>
            <h2>
              {t('practice.take', { n: shownAt + 1 })}
              {(shown.tempo !== 100 || shown.key !== 0) && (
                <small>
                  {shown.tempo !== 100 && ` ${shown.tempo}%`}
                  {shown.key !== 0 && ` ${t('stage.key')} ${signed(shown.key)}`}
                </small>
              )}
            </h2>
            <div className="practice-score" data-grade={report.grade} role="status">
              <b>
                {Math.round(report.accuracy)}
                <small>%</small>
              </b>
              <p>{t(`practice.grade.${report.grade}`)}</p>
            </div>
            {unheard && <p className="practice-change" data-trend="worse">{t('practice.unheard')}</p>}
            {change && (
              <p className="practice-change" data-trend={change.trend}>
                {change.trend === 'same' ? t('practice.same') : t(change.trend === 'better' ? 'practice.better' : 'practice.worse', { n: Math.abs(Math.round(change.points)) })}
                {progress?.latestIsBest && shownAt === ofPart.length - 1 && <em>{t('practice.best')}</em>}
              </p>
            )}
            <dl className="practice-facts">
              <div>
                <dt>{t('practice.fact.notes')}</dt>
                <dd>{t('practice.notes', { hit: report.hit, total: report.total })}</dd>
              </div>
              <div>
                <dt>{t('practice.fact.pitch')}</dt>
                <dd data-lean={report.pitch?.lean}>{!report.pitch ? '–' : report.pitch.lean === 'on' ? t('practice.pitch.on') : t(report.pitch.lean === 'flat' ? 'practice.pitch.flat' : 'practice.pitch.sharp', { cents })}</dd>
              </div>
              <div>
                <dt>{t('practice.fact.timing')}</dt>
                <dd data-lean={report.timing?.lean}>{!report.timing ? t('practice.timing.unknown') : report.timing.lean === 'on' ? t('practice.timing.on') : t(report.timing.lean === 'late' ? 'practice.timing.late' : 'practice.timing.early', { ms: Math.abs(report.timing.ms) })}</dd>
              </div>
            </dl>
            {troubled.length > 0 && (
              <div className="practice-trouble">
                <h3>{t('practice.workOn')}</h3>
                <ul lang={lyrics.language ?? undefined}>
                  {troubled.slice(0, 14).map((word, index) => (
                    <li key={index} data-verdict={word.verdict} title={t(`practice.verdict.${word.verdict as Exclude<NoteVerdict, 'hit'>}`)}>
                      {word.text}
                      <small lang="">{t(`practice.verdict.${word.verdict as Exclude<NoteVerdict, 'hit'>}`)}</small>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="practice-hear">
              <h3>{t('practice.hear')}</h3>
              <div className="cover-seg wide" role="group" aria-label={t('practice.hear')}>
                {REPLAY_SOURCES.map((each) => (
                  <button key={each} aria-pressed={(shown.take ? source : 'original') === each} disabled={(each !== 'original' && !shown.take) || (each === 'original' && !song.media.vocals)} onClick={() => setSource(each)}>
                    {t(`practice.hear.${each}`)}
                  </button>
                ))}
              </div>
              <button
                className="primary"
                disabled={!canPlay || busy || (!shown.take && !song.media.vocals)}
                onClick={() => (phase === 'replay' ? halt() : hearBack())}
                title={`${t('practice.hearHint')} (H)`}
              >
                {phase === 'replay' ? <PauseIcon /> : <PlayIcon />}
                {t(phase === 'replay' ? 'practice.stop' : 'practice.hearPlay')}
              </button>
              {!shown.take && <p className="practice-hint">{t(coversOn() ? 'practice.takeGone' : 'practice.noTake')}</p>}
            </div>

            {ofPart.length > 1 && (
              <div className="practice-takes">
                <h3>
                  {t('practice.takes')}
                  {progress && progress.count > 1 && Math.abs(progress.sinceFirst) >= 1 && <small>{t(progress.sinceFirst > 0 ? 'practice.sinceFirst.up' : 'practice.sinceFirst.down', { n: Math.abs(Math.round(progress.sinceFirst)) })}</small>}
                </h3>
                <ol>
                  {ofPart.map((attempt, index) => (
                    <li key={attempt.id}>
                      <button
                        aria-pressed={attempt.id === selected}
                        data-best={progress?.best === index ? 'true' : undefined}
                        aria-label={`${t('practice.take', { n: index + 1 })}: ${Math.round(attempt.report.accuracy)}%`}
                        title={`${t('practice.take', { n: index + 1 })}: ${Math.round(attempt.report.accuracy)}%`}
                        onClick={() => {
                          halt()
                          setSelected(attempt.id)
                          setPhase('review')
                        }}
                      >
                        <i style={{ height: `${Math.max(attempt.report.accuracy, 4)}%` }} />
                        <span>{index + 1}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
        <p className="practice-private">{t('practice.private')}</p>
      </aside>

      {busy && phase !== 'loading' && (
        <div className="stage-toast" role="status">
          {t('practice.preparing')}
          <span className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
      {soundFailed && !busy && (
        <div className="stage-toast" role="status">
          {soundFailed}
        </div>
      )}
      {phase === 'loading' && <div className="practice-cover">{t('stage.loading', { title: manifest.title })}</div>}
      {phase === 'error' && (
        <div className="practice-cover">
          <p>{t('stage.failed')}</p>
          <p className="practice-hint">{error}</p>
          <button className="primary" onClick={onClose}>
            {t('common.back')}
          </button>
        </div>
      )}
    </div>
  )
}
