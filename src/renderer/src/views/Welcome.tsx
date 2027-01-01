import { Mascot } from '../Mascot'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { LANGUAGES, getLanguage, setLanguage, t } from '@shared/i18n'
import { SCORING_CHOICES, type ScoringChoice } from '@shared/scoring'
import type { RemoteInfo } from '@shared/types'
import { listMics, loadMicDevices, MIC_CHANGED, openMicStream } from '../audio/micDevice'
import { listOutputs, loadOutputDevice, OUTPUT_CHANGED, playTestSound } from '../audio/output'
import { BrandMark, GlobeIcon, MicIcon, PersonIcon, PhoneIcon, SearchIcon, SpeakerIcon, StarIcon, TargetIcon } from '../icons'
import { glimmer, makeGlimmer, paintStar, type Glimmer } from '../starlight'
import { MicPicker } from './MicPicker'
import { OutputPicker } from './OutputPicker'
import { SingerBadge } from './QueuePanel'

/** Remembered once the setup has been finished or skipped, so that it is shown only the first time. */
const SETUP_KEY = 'setupDone'
export const needsSetup = (): boolean => localStorage.getItem(SETUP_KEY) == null
const finishSetup = (): void => localStorage.setItem(SETUP_KEY, '1')
/** How long the panel takes to go when the setup is left, in milliseconds. Matches the fade in the styles. */
const CLOSE_MS = 200

/**
 * How loud a peak has to be, and for how many frames in a row, before the
 * microphone counts as heard: above the hum of a room, within reach of a
 * spoken word at arm's length.
 */
const HEARD_LEVEL = 0.1
const HEARD_FRAMES = 8

/**
 * A bar that moves with the chosen microphone, so it can be seen to be heard
 * before a song is started. Asking for the microphone here also gets the
 * system's permission question out of the way.
 */
function MicLevel({ energy }: { energy: RefObject<number> }) {
  const bar = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'waiting' | 'heard' | 'refused'>('waiting')
  // Listen again whenever a different microphone is ticked.
  const [choice, setChoice] = useState(0)
  useEffect(() => {
    const changed = () => setChoice((count) => count + 1)
    window.addEventListener(MIC_CHANGED, changed)
    return () => window.removeEventListener(MIC_CHANGED, changed)
  }, [])

  useEffect(() => {
    let cancelled = false
    let frame = 0
    let stream: MediaStream | null = null
    const audio = new AudioContext()
    setState('waiting')
    const listen = async () => {
      const allowed = await window.utabako.allowMicrophone().catch(() => false)
      if (!allowed) throw new Error('denied')
      stream = await openMicStream(loadMicDevices()[0] ?? '')
      if (cancelled) return
      // Devices only give their names once the microphone is allowed: have the lists read them again.
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
      const hearing = audio.createAnalyser()
      hearing.fftSize = 1024
      audio.createMediaStreamSource(stream).connect(hearing)
      const samples = new Float32Array(hearing.fftSize)
      let loud = 0
      const tick = () => {
        frame = requestAnimationFrame(tick)
        hearing.getFloatTimeDomainData(samples)
        let peak = 0
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
        const level = Math.min(1, peak * 3)
        if (bar.current) bar.current.style.transform = `scaleX(${level})`
        energy.current = level
        loud = peak > HEARD_LEVEL ? loud + 1 : 0
        if (loud === HEARD_FRAMES) setState('heard')
      }
      tick()
    }
    listen().catch(() => !cancelled && setState('refused'))
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach((track) => track.stop())
      void audio.close()
      energy.current = 0
    }
  }, [choice, energy])

  return (
    <div className="welcome-level" data-state={state}>
      <div className="welcome-meter" role="img" aria-label={t('settings.mic')}>
        <div ref={bar} />
      </div>
      <p aria-live="polite">{t(state === 'refused' ? 'mic.denied' : state === 'heard' ? 'setup.micHeard' : 'setup.micTry')}</p>
    </div>
  )
}

/** How long the two notes of the test sound last, in milliseconds. */
const TEST_SOUND_MS = 900

/** Plays the test sound, and shows that it is playing for those who cannot yet hear it. */
function TestSound() {
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => setPlaying(false), TEST_SOUND_MS)
    return () => clearTimeout(timer)
  }, [playing])
  return (
    <button
      className="secondary welcome-test"
      data-playing={playing || undefined}
      onClick={() => {
        setPlaying(true)
        void playTestSound()
      }}
    >
      <span className="welcome-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {t('settings.outputTest')}
    </button>
  )
}

interface PanelStar {
  x: number
  y: number
  /** 0.3 far and faint, 1 near and bright. */
  depth: number
  light: Glimmer
  rays: boolean
  tint: string
}

/** A small repeatable random-number source, so the stars are in the same places every time. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

/**
 * A little of the night sky in the foot of the panel, under the step in hand.
 * The stars glimmer as they do everywhere else in the app, brighten while the
 * microphone check hears a voice, and one falls when the setup is finished.
 */
function WelcomeStars({ energy, shoot }: { energy: RefObject<number>; shoot: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const falling = useRef(false)
  useEffect(() => {
    if (shoot) falling.current = true
  }, [shoot])

  useEffect(() => {
    const element = canvas.current!
    const c = element.getContext('2d')!
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const random = seeded(77)
    const stars: PanelStar[] = Array.from({ length: 64 }, () => ({
      x: random(),
      y: random(),
      depth: 0.3 + random() * 0.7,
      light: makeGlimmer(random),
      rays: random() < 0.1,
      tint: random() < 0.3 ? '255,230,189' : random() < 0.5 ? '190,208,255' : '226,231,255',
    }))
    let width = 0
    let height = 0
    let frame = 0
    let last = performance.now()
    // Brightness follows the voice, but smoothly: up quickly, down slowly.
    let lift = 0
    let meteor: { x: number; y: number; vx: number; vy: number; life: number; span: number } | null = null

    const paint = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const seconds = now / 1000
      const heard = Math.min(Math.max(energy.current ?? 0, 0), 1)
      lift += (heard - lift) * Math.min(dt * (heard > lift ? 6 : 1.2), 1)

      c.clearRect(0, 0, width, height)
      c.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        if (!still) glimmer(star.light, seconds, star.depth > 0.55)
        const alpha = (still ? 0.7 : star.light.shine) * star.depth * (0.55 + 0.45 * lift)
        paintStar(c, star.x * width, star.y * height, star.depth * (1.3 + lift * 0.6), alpha, star.tint, star.light.glint, star.rays)
      }

      if (falling.current && !still) {
        falling.current = false
        const angle = Math.PI * 0.16
        meteor = { x: width * 0.92, y: height * 0.52, vx: -Math.cos(angle) * 560, vy: Math.sin(angle) * 560, life: 0.9, span: 0.9 }
      }
      if (meteor) {
        meteor.x += meteor.vx * dt
        meteor.y += meteor.vy * dt
        meteor.life -= dt
        const shine = Math.min((meteor.span - meteor.life) * 8, 1) * Math.min(Math.max(meteor.life, 0) * 3, 1)
        const tailX = meteor.x - meteor.vx * 0.2
        const tailY = meteor.y - meteor.vy * 0.2
        const tail = c.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
        tail.addColorStop(0, `rgba(255, 244, 220, ${shine * 0.9})`)
        tail.addColorStop(1, 'rgba(255, 244, 220, 0)')
        c.globalAlpha = 1
        c.strokeStyle = tail
        c.lineWidth = 1.8
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(meteor.x, meteor.y)
        c.lineTo(tailX, tailY)
        c.stroke()
        if (meteor.life <= 0) meteor = null
      }
    }
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      paint(now)
    }
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = element.clientWidth
      height = element.clientHeight
      element.width = width * ratio
      element.height = height * ratio
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      // With motion turned down nothing redraws by itself, so a new size is painted here.
      if (still) paint(performance.now())
    }
    const watcher = new ResizeObserver(resize)
    watcher.observe(element)
    resize()
    if (!still) frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      watcher.disconnect()
    }
  }, [energy])

  return <canvas ref={canvas} className="welcome-stars" aria-hidden="true" />
}

/** The names of the speakers and microphones in use, for the list of steps. */
function useDeviceNames(): { speakers: string; mics: string } {
  const [names, setNames] = useState({ speakers: '', mics: '' })
  useEffect(() => {
    let gone = false
    const refresh = async () => {
      const [outputs, mics] = await Promise.all([listOutputs(), listMics()])
      if (gone) return
      const chosen = loadMicDevices()
      setNames({
        speakers: outputs.find((output) => output.id === loadOutputDevice())?.label ?? '',
        mics: mics
          .filter((mic) => chosen.includes(mic.id))
          .map((mic) => mic.label)
          .join(', '),
      })
    }
    void refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    window.addEventListener(OUTPUT_CHANGED, refresh)
    window.addEventListener(MIC_CHANGED, refresh)
    return () => {
      gone = true
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      window.removeEventListener(OUTPUT_CHANGED, refresh)
      window.removeEventListener(MIC_CHANGED, refresh)
    }
  }, [])
  return names
}

/** The code a phone scans to join, shown at the end so that the first guest can be handed it. */
function PhoneCode() {
  const [remote, setRemote] = useState<RemoteInfo | null>(null)
  useEffect(() => {
    let gone = false
    void window.utabako
      .getRemote()
      .then((info) => !gone && setRemote(info))
      .catch(() => undefined)
    return () => {
      gone = true
    }
  }, [])
  return (
    <div className="welcome-phone">
      {remote ? <img src={remote.qrDataUrl} alt={t('qr.title')} /> : <div className="qr-placeholder" />}
      <ul>
        <li>
          <span className="setting-sign" aria-hidden="true">
            <PhoneIcon />
          </span>
          <div>
            <strong>{t('setup.phones.remote')}</strong>
            <p>{t('setup.phones.remoteText')}</p>
          </div>
        </li>
        <li>
          <span className="setting-sign" aria-hidden="true">
            <MicIcon />
          </span>
          <div>
            <strong>{t('mic.title')}</strong>
            <p>{t('setup.phones.micText')}</p>
          </div>
        </li>
      </ul>
    </div>
  )
}

/** What the pretend search in the demo types, and the made-up song it finds. */
const DEMO_QUERY = 'harbour lanterns'
const DEMO_TITLE = 'Harbour Lanterns'
const DEMO_ARTIST = 'The Tidewater Band'

type DemoPhase = 'typing' | 'found' | 'press' | 'adding' | 'ready'
/** How long each part of the demo is held before the next, in milliseconds. */
const DEMO_HOLD: Record<Exclude<DemoPhase, 'typing'>, number> = { found: 1300, press: 320, adding: 2100, ready: 2800 }
const DEMO_NEXT: Record<Exclude<DemoPhase, 'typing'>, DemoPhase> = { found: 'press', press: 'adding', adding: 'ready', ready: 'typing' }

/**
 * Getting a song, acted out: a title is typed, the song is found, Queue is
 * pressed, it gets ready and waits in the queue. It plays over and over
 * beside the three things there are to do, lighting each as it happens. The
 * words on it are the app's own, so it reads the same as the real page.
 */
function SongDemo({ singer }: { singer: string }) {
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  // With motion turned down it stands at the end, with everything in place.
  const [phase, setPhase] = useState<DemoPhase>(still ? 'ready' : 'typing')
  const [typed, setTyped] = useState(still ? DEMO_QUERY.length : 0)

  useEffect(() => {
    if (still) return
    let timer: ReturnType<typeof setTimeout>
    if (phase === 'typing') {
      // A pause before the first letter and after the last, as someone typing would leave.
      const wait = typed === 0 ? 600 : typed < DEMO_QUERY.length ? 80 : 450
      timer = setTimeout(() => (typed < DEMO_QUERY.length ? setTyped(typed + 1) : setPhase('found')), wait)
    } else {
      const next = DEMO_NEXT[phase]
      timer = setTimeout(() => {
        if (next === 'typing') setTyped(0)
        setPhase(next)
      }, DEMO_HOLD[phase])
    }
    return () => clearTimeout(timer)
  }, [phase, typed, still])

  const doing = phase === 'typing' ? 0 : phase === 'ready' ? 2 : 1
  const todo = [
    { name: t('library.search'), text: t('setup.songs.search') },
    { name: t('library.queue'), text: t('setup.songs.queue') },
    { name: t('queue.start'), text: t('setup.songs.sing') },
  ]
  const queued = phase === 'adding' || phase === 'ready'
  return (
    <div className="welcome-songs">
      <div className="welcome-demo" data-phase={phase} aria-hidden="true">
        <div className="demo-search">
          <SearchIcon />
          {typed > 0 ? <span>{DEMO_QUERY.slice(0, typed)}</span> : <span className="demo-placeholder">{t('songs.search')}</span>}
          {phase === 'typing' && typed > 0 && <i className="demo-caret" />}
        </div>
        <div className="demo-label" data-shown={phase !== 'typing' || undefined}>
          {t('songs.fromYouTube')}
        </div>
        <div className="demo-row" data-shown={phase !== 'typing' || undefined}>
          <span className="demo-cover">
            <StarIcon />
          </span>
          <span className="demo-meta">
            <strong>{DEMO_TITLE}</strong>
            <small>{DEMO_ARTIST}</small>
          </span>
          {queued ? (
            phase === 'ready' ? (
              <span className="demo-tag ready">{t('songs.readyTag')}</span>
            ) : (
              <span className="demo-progress">
                <small>{t('library.preparing')}</small>
                <i />
              </span>
            )
          ) : (
            <span className="demo-button">{t('library.queue')}</span>
          )}
        </div>
        <div className="demo-label" data-shown>
          {t('queue.upNext')}
        </div>
        <div className="demo-slot" data-filled={queued || undefined}>
          {queued && (
            <>
              <SingerBadge name={singer.trim() || 'Open Karaoke'} />
              <span className="demo-meta">
                <strong>{DEMO_TITLE}</strong>
                <small>{singer.trim() || DEMO_ARTIST}</small>
              </span>
            </>
          )}
        </div>
      </div>
      <ol className="welcome-todo">
        {todo.map((item, index) => (
          <li key={index} data-on={still || index === doing || undefined}>
            <b>{index + 1}</b>
            <div>
              <strong>{item.name}</strong>
              <p>{item.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

interface Step {
  /** What the list of steps calls it. */
  name: string
  sign: ReactNode
  /** What is chosen right now, shown under the name; null for a step that shows something and sets nothing. */
  value: string | null
  title: string
  hint: string
  body: ReactNode
}

interface Props {
  singer: string
  onSinger(name: string): void
  scoring: ScoringChoice
  /** Opened again from Settings, not shown because the app is new. */
  again?: boolean
  /** Go on to the app. `finished` is true when the last step was reached, false when it was skipped or closed. */
  onDone(finished: boolean): void
}

/**
 * The first thing a new install shows: a few short steps that set the
 * language, a name, where the sound goes, which microphone listens and how
 * singing is scored. Each step changes the real setting at once, so skipping
 * part-way keeps whatever was chosen so far, and the list down the side
 * always shows what is set. Everything here is also in Settings.
 */
export function Welcome({ singer, onSinger, scoring, again, onDone }: Props) {
  const [step, setStep] = useState(0)
  // Which way the last move went, so the new step can come in from that side.
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const go = (next: number) => {
    setDirection(next >= step ? 'forward' : 'back')
    setStep(next)
  }
  // How loud the microphone is, 0 to 1: written by the microphone check, read by the stars.
  const energy = useRef(0)
  const language = getLanguage()
  const devices = useDeviceNames()
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // Leaving takes a moment, so the panel can be seen to go rather than vanish.
  const [closing, setClosing] = useState(false)
  const leave = (finished: boolean) => {
    if (closing) return
    finishSetup()
    setClosing(true)
    setTimeout(() => onDone(finished), CLOSE_MS)
  }

  const steps: Step[] = [
    {
      name: t('nav.language'),
      sign: <GlobeIcon />,
      value: LANGUAGES.find((option) => option.code === language)?.name ?? '',
      title: t('setup.welcome'),
      hint: t('setup.intro'),
      body: (
        <div className="welcome-languages" role="group" aria-label={t('nav.language')}>
          {LANGUAGES.map((option) => (
            <button key={option.code} lang={option.tag} aria-pressed={language === option.code} onClick={() => setLanguage(option.code)}>
              {option.name}
            </button>
          ))}
        </div>
      ),
    },
    {
      name: t('setup.namePlaceholder'),
      sign: <PersonIcon />,
      value: singer.trim(),
      title: t('setup.name'),
      hint: t('setup.nameHint'),
      body: (
        <div className="welcome-singer">
          {singer.trim() ? (
            <SingerBadge name={singer.trim()} />
          ) : (
            <span className="badge unnamed" aria-hidden="true">
              <PersonIcon />
            </span>
          )}
          <input
            type="text"
            autoFocus
            maxLength={24}
            placeholder={t('setup.namePlaceholder')}
            aria-label={t('setup.namePlaceholder')}
            value={singer}
            onChange={(event) => onSinger(event.target.value)}
          />
        </div>
      ),
    },
    {
      name: t('settings.output'),
      sign: <SpeakerIcon />,
      value: devices.speakers || t('settings.outputDefault'),
      title: t('settings.output'),
      hint: t('setup.outputHint'),
      body: (
        <>
          <OutputPicker />
          <TestSound />
        </>
      ),
    },
    {
      name: t('settings.mic'),
      sign: <MicIcon />,
      value: devices.mics || t('settings.outputDefault'),
      title: t('settings.mic'),
      hint: t('setup.micHint'),
      body: (
        <>
          <MicPicker />
          <MicLevel energy={energy} />
          <p className="welcome-aside">{t('setup.micPhone')}</p>
        </>
      ),
    },
    {
      name: t('settings.scoring'),
      sign: <TargetIcon />,
      value: t(`settings.scoring.${scoring}`),
      title: t('settings.scoring'),
      hint: t('setup.scoringHint'),
      body: (
        <div className="welcome-choices" role="radiogroup" aria-label={t('settings.scoring')}>
          {SCORING_CHOICES.map((mode) => (
            <button key={mode} role="radio" aria-checked={scoring === mode} onClick={() => void window.utabako.setScoring?.(mode)}>
              <strong>{t(`settings.scoring.${mode}`)}</strong>
              <span>{t(`setup.scoring.${mode}`)}</span>
            </button>
          ))}
        </div>
      ),
    },
    // The last two set nothing: they show how a song is got, and what a phone can do.
    {
      name: t('nav.find'),
      sign: <SearchIcon />,
      value: null,
      title: t('setup.songsTitle'),
      hint: t('setup.songsHint'),
      body: <SongDemo singer={singer} />,
    },
    {
      name: t('setup.phones'),
      sign: <PhoneIcon />,
      value: null,
      title: t('setup.phonesTitle'),
      hint: t('setup.phonesHint'),
      body: <PhoneCode />,
    },
  ]
  const done = step === steps.length - 1
  const { title, hint, body } = steps[step]
  const forward = () => (done ? leave(true) : go(step + 1))

  // Each step is announced, and the keyboard starts from its top; the name field takes the cursor itself.
  useEffect(() => {
    if (!document.activeElement?.closest('.welcome-step')) heading.current?.focus()
  }, [step])

  // Enter goes on, as it would in any form. Escape closes a setup that was opened on purpose, but is
  // not a way out of the first-run one. Tab stays inside the panel: the app behind is not in reach.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && again) return leave(false)
      if (event.key === 'Tab' && panel.current) {
        const stops = [...panel.current.querySelectorAll<HTMLElement>('button, input')].filter((item) => !(item as HTMLButtonElement).disabled)
        const first = stops[0]
        const last = stops[stops.length - 1]
        const at = document.activeElement
        if (!panel.current.contains(at) || (!event.shiftKey && at === last)) {
          event.preventDefault()
          first?.focus()
        } else if (event.shiftKey && at === first) {
          event.preventDefault()
          last?.focus()
        }
        return
      }
      if (event.key !== 'Enter' || event.isComposing || event.target instanceof HTMLButtonElement) return
      forward()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-label={t('setup.welcome')} data-closing={closing || undefined}>
      <div className="welcome-panel" ref={panel}>
        <nav className="welcome-rail" aria-label={t('setup.step', { n: step + 1, total: steps.length })}>
          <div className="welcome-brand">
            <span className="brand-mark">
              <BrandMark />
            </span>
            Open Karaoke
          </div>
          <ol>
            {steps.map((item, index) => (
              <li key={index} data-tour={(item.value === null && steps[index - 1]?.value !== null) || undefined}>
                <button aria-current={index === step ? 'step' : undefined} data-passed={index < step || undefined} onClick={() => go(index)}>
                  <span className="setting-sign" aria-hidden="true">
                    {item.sign}
                  </span>
                  <span className="welcome-rail-text">
                    <strong>{item.name}</strong>
                    {item.value !== null && <small>{item.value || '\u2014'}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="welcome-main">
          <WelcomeStars energy={energy} shoot={done} />
          {/* One step at a time; the key makes each arrive afresh, from the side it was reached from. */}
          <section key={step} className="welcome-step" data-from={direction} data-first={step === 0 || undefined}>
            {/* The mascot greets at the start and celebrates at the end. */}
            {step === 0 && <Mascot pose="wave" size={132} className="welcome-mascot" />}
            {done && <Mascot pose="success" size={132} className="welcome-mascot" />}
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            <p className="welcome-hint">{hint}</p>
            <div className="welcome-body">{body}</div>
          </section>

          <footer className="welcome-foot">
            {!done && (
              <button className="ghost" onClick={() => leave(false)}>
                {t(again ? 'common.done' : 'setup.skip')}
              </button>
            )}
            {step > 0 && (
              <button className="secondary" onClick={() => go(step - 1)}>
                {t('common.back')}
              </button>
            )}
            <button className="primary" onClick={forward}>
              {t(done ? 'setup.finish' : 'setup.next')}
            </button>
          </footer>
        </div>
      </div>
    </div>
  )
}
