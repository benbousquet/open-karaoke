import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RemoteCommand } from '@shared/types'
// The very sky the computer's own window shows, so the two always match.
import { Sky } from '../renderer/src/Sky'
import { BackIcon } from './components/Icon'
import { KeySheet } from './components/KeySheet'
import { DoorAnswer, DoorScreen } from './components/Door'
import { NameSheet } from './components/NameSheet'
import { Side } from './components/Side'
import { WatchDock } from './components/WatchDock'
import { createSend, EMPTY_STATE, errorText, eventsPath, type Answers, type PhoneState } from './lib/api'
import { CODE } from '@shared/relayProtocol'
import { DirectLink } from './lib/directLink'
import { keepsListening, standingOf } from './lib/door'
import type { Standing } from '@shared/waitingRoom'
import { askWatch, Watcher } from './lib/watch'
import { keepFor } from './lib/keep'
import { PhoneMic } from './lib/phoneMic'
import { moveItem } from './lib/queue'
import { readList, rememberMine, rememberPick, savedSinger, type Pick } from './lib/storage'
import { useMedia } from './lib/useMedia'
import { languageTag, startingLanguage, translator, type LanguageOption, type Words } from './lib/words'
import { RemoteContext, type AddRequest, type KeyQuestion, type Mark, type Remote, type ScreenId } from './remote'
import { Detail } from './screens/Detail'
import { Home } from './screens/Home'

export interface Setup {
  /** Every language's words, and the languages on offer, as the computer wrote them into the page. */
  words: Words
  languages: LanguageOption[]
  /** The computer's guess at this phone's language. */
  guess: string
  /** The token from the page's address; it unlocks the API. */
  token: string
  /** This phone's own id. */
  client: string
  /** The screen to open on, and whether to slide it over the home screen straight away. */
  screen: ScreenId
  slid: boolean
  /** The key of a watch party, when the page was opened from a party's link; otherwise null. */
  watchKey: string | null
}

/** Recommendations ask YouTube, so the answer is kept for a few minutes. */
const KEEP_RECOMMENDED = 5 * 60_000
const TOAST_MS = 2600
const RECONNECT_MS = 2000

/**
 * The phone remote.
 *
 * Two panes: the home screen, and whichever screen is open. On a phone the
 * open screen slides over the home; on a tablet they sit side by side, with
 * the queue in a third column when it is held sideways. Over them: the sheet
 * that asks for a name, the sheet that asks for a key, and short messages.
 */
export function App({ setup }: { setup: Setup }) {
  const { words, languages, token, client, watchKey } = setup

  // ---- words
  const [language, setLanguageCode] = useState(() => startingLanguage(words, localStorage.getItem('language'), setup.guess))
  const t = useMemo(() => translator(words, language), [words, language])
  const latestWords = useRef(t) // the latest `t`, for things that answer later than they were asked
  latestWords.current = t
  const setLanguage = useCallback((code: string) => {
    localStorage.setItem('language', code)
    setLanguageCode(code)
  }, [])
  useEffect(() => {
    document.documentElement.lang = languageTag(languages, language)
  }, [languages, language])

  // ---- what the computer says
  const [state, setState] = useState<PhoneState>(EMPTY_STATE)
  const [heardAt, setHeardAt] = useState(() => performance.now())
  const [removed, setRemoved] = useState(false)
  /** Where this phone stands at the door, when the host asks before letting phones join. Null once it is in. */
  const [door, setDoor] = useState<Standing | null>(null)
  /** Counts the times the person has asked to be let in again: each one opens the connection afresh. */
  const [asking, setAsking] = useState(0)
  const send = useMemo(() => createSend(token, client, () => latestWords.current('error')), [token, client])
  const recommended = useMemo(() => keepFor(KEEP_RECOMMENDED, () => send<Answers['recommended']>('GET', 'recommended').then((data) => data.rows || [])), [send])
  // Experimental: when the page came through the internet link (its address then holds a party's code, not the
  // computer's own token), microphone readings can go straight to the computer over the Wi-Fi instead.
  const direct = useMemo(
    () =>
      CODE.test(token) && DirectLink.possible
        ? new DirectLink((offer) =>
            send<Answers['direct']>('POST', 'direct', { sdp: offer })
              .then((answer) => answer.sdp ?? null)
              .catch(() => null),
          )
        : null,
    [send, token],
  )
  // Readings go down the direct link when there is one, and the usual way otherwise.
  const mic = useMemo(() => new PhoneMic((readings) => void (direct?.send(readings) || send('POST', 'mic', { readings }).catch(() => undefined))), [send, direct])

  // ---- the watch party: the host's screen, shown above the remote when the page came from a party's link
  const watcher = useMemo(() => {
    if (!watchKey) return null
    const made = new Watcher(askWatch(token, client, watchKey))
    made.name = savedSinger
    return made
  }, [token, client, watchKey])
  useEffect(() => () => watcher?.leave(), [watcher])

  // ---- which screen is open
  const wide = useMedia('(min-width: 700px)')
  const landscape = useMedia('(min-width: 1000px)')
  const [screen, setScreen] = useState<ScreenId>(setup.screen === 'queue' && landscape ? 'songs' : setup.screen)
  const [slid, setSlid] = useState(setup.slid)
  /** Counts openings: each one starts its screen clean. */
  const [opening, setOpening] = useState(0)
  /** True from a screen's opening until the computer next sends news: rows ease in on arrival, not on every refresh. */
  const [fresh, setFresh] = useState(true)
  const detail = useRef<HTMLElement>(null)
  const open = useCallback(
    (name: ScreenId, slide = true) => {
      // Held sideways, a tablet already shows the queue in its own column.
      setScreen(name === 'queue' && landscape ? 'songs' : name)
      setOpening((count) => count + 1)
      setFresh(true)
      if (slide) setSlid(true)
      detail.current?.scrollTo(0, 0)
    },
    [landscape],
  )
  const turned = useRef(landscape)
  useEffect(() => {
    if (turned.current === landscape) return
    turned.current = landscape
    open(screen, false)
  }, [landscape, open, screen])

  // ---- short messages
  const [message, setMessage] = useState({ text: '', shown: false })
  const messageTimer = useRef(0)
  const toast = useCallback((text: string) => {
    setMessage({ text, shown: true })
    clearTimeout(messageTimer.current)
    messageTimer.current = window.setTimeout(() => setMessage((current) => ({ ...current, shown: false })), TOAST_MS)
  }, [])

  // ---- the live connection
  useEffect(() => {
    let events: EventSource | null = null
    let retry = 0
    let over = false // removed by the host, or the page is going away
    const listen = (): void => {
      const source = (events = new EventSource(eventsPath(token, client, savedSinger())))
      source.addEventListener('state', (event) => {
        setState(JSON.parse((event as MessageEvent<string>).data) as PhoneState)
        setHeardAt(performance.now())
        setFresh(false) // a refresh, not an arrival: no entrance
      })
      // The waiting room: the computer says where this phone stands instead of sending the party.
      source.addEventListener('door', (event) => {
        const standing = standingOf((event as MessageEvent<string>).data)
        if (!standing) return
        if (standing === 'blocked') {
          over = true
          source.close()
          void mic.stop()
          direct?.close()
          return setRemoved(true)
        }
        setDoor(standing === 'in' ? null : standing)
        // Let in: whatever screen is open starts afresh, since everything it asked for while outside was refused.
        if (standing === 'in') setOpening((count) => count + 1)
        if (keepsListening(standing)) return
        // Turned away: stop here. Reconnecting would be asking again, and that is for the person to choose.
        over = true
        source.close()
        void mic.stop()
        direct?.close()
      })
      // The host removed this phone: say so, and stop asking.
      source.addEventListener('removed', () => {
        over = true
        source.close()
        void mic.stop() // a removed phone stops listening, too
        direct?.close()
        watcher?.leave() // and stops watching
        setRemoved(true)
      })
      source.onerror = () => {
        source.close()
        if (!over) retry = window.setTimeout(listen, RECONNECT_MS)
      }
    }
    listen()
    return () => {
      over = true
      clearTimeout(retry)
      events?.close()
      void mic.stop()
      direct?.close()
    }
  }, [token, client, mic, direct, asking, watcher])

  // ---- your name
  const [singer, setSinger] = useState(savedSinger)
  const [nameOpen, setNameOpen] = useState(() => !savedSinger())
  /** What to add once the name sheet is done. */
  const pending = useRef<(() => void) | null>(null)
  const giveName = (name: string): void => {
    localStorage.setItem('singer', name)
    setSinger(name)
    void send('POST', 'hello', { name }).catch(() => undefined) // the computer shows who is connected
    setNameOpen(false)
    const run = pending.current
    pending.current = null
    run?.()
  }

  // ---- choosing a key
  const [question, setQuestion] = useState<KeyQuestion | null>(null)
  const [keyOpen, setKeyOpen] = useState(false)
  const askKey = useCallback((asked: KeyQuestion) => {
    setQuestion(asked)
    setKeyOpen(true)
  }, [])
  const answerKey = (key: number): void => {
    setKeyOpen(false)
    question?.done(key)
  }

  // ---- adding to the queue
  const [mine, setMine] = useState(() => new Set(readList<string>(localStorage.getItem('mine'))))
  const [picks, setPicks] = useState(() => readList<Pick>(localStorage.getItem('picks')))
  const add = useCallback(
    async (request: AddRequest, title: string, mark: Mark): Promise<void> => {
      const t = latestWords.current
      const name = savedSinger()
      if (!name) {
        pending.current = () => void add(request, title, mark)
        return setNameOpen(true)
      }
      // Ask which key, starting from the one this singer used last time.
      if (request.key == null) {
        const song = request.songId ?? request.videoId
        const { key = 0 } = await send<Answers['key']>('GET', `key?singer=${encodeURIComponent(name)}&songId=${encodeURIComponent(song)}`).catch((): Answers['key'] => ({}))
        return askKey({ title, key, confirm: t('addToQueue'), done: (chosen) => void add({ ...request, key: chosen }, title, mark) })
      }
      // Show the result at once; put it back if the request fails.
      mark(true)
      try {
        const { id } = await send<Answers['queue']>('POST', 'queue', { ...request, singer: name })
        setMine((current) => {
          const next = rememberMine([...current], id)
          localStorage.setItem('mine', JSON.stringify(next))
          return new Set(next)
        })
        setPicks((current) => {
          const next = rememberPick(current, { songId: request.songId, videoId: request.videoId, title })
          localStorage.setItem('picks', JSON.stringify(next))
          return next
        })
        toast(t('added', { title }))
        window.setTimeout(() => mark(false), 2500)
      } catch (error) {
        mark(false)
        toast(errorText(error))
      }
    },
    [send, askKey, toast],
  )

  // ---- the remote control and the queue
  const control = useCallback((command: RemoteCommand) => void send('POST', 'control', { action: command }).catch((error: unknown) => toast(errorText(error))), [send, toast])
  const moveTo = useCallback(
    (id: string, to: number) => {
      // Show the new order at once; the computer's answer will confirm it.
      setState((current) => ({ ...current, queue: moveItem(current.queue, id, to) }))
      void send('POST', `queue/${id}/move`, { to }).catch((error: unknown) => toast(errorText(error)))
    },
    [send, toast],
  )

  // The styles switch on these: which pane is in front, which sheet is up, and whether this phone was removed.
  useEffect(() => {
    const flags = document.body.dataset
    flags.open = String(slid)
    flags.sheet = nameOpen ? 'open' : 'closed'
    flags.keysheet = keyOpen ? 'open' : 'closed'
    if (removed) flags.removed = 'true'
    else delete flags.removed
    if (watcher) flags.watch = 'true'
  }, [slid, nameOpen, keyOpen, removed, watcher])

  const remote: Remote = { t, language, languages, setLanguage, state, heardAt, send, mine, picks, mic, direct, watching: watcher != null, toast, control, add: (...args) => void add(...args), askKey, moveTo }

  return (
    <RemoteContext.Provider value={remote}>
      {/* Behind everything: the clouds of colour, and the sky drawn over them. */}
      <div className="backdrop">
        <Sky japanese={language === 'ja'} />
      </div>
      {watcher && <WatchDock watcher={watcher} />}
      <div className="panes">
        <Home singer={singer} current={wide ? screen : null} onName={() => setNameOpen(true)} onOpen={open} />

        <section className={fresh ? 'pane detail fresh' : 'pane detail'} ref={detail}>
          <div className="bar">
            <button className="back" id="back" aria-label={t('back')} onClick={() => setSlid(false)}>
              <BackIcon />
            </button>
            <h1 id="heading">{t(screen)}</h1>
          </div>
          <Detail key={opening} screen={screen} recommended={recommended} />
        </section>

        <Side />
      </div>

      <div
        className="scrim"
        id="scrim"
        onClick={() => {
          pending.current = null
          setNameOpen(false)
          setKeyOpen(false)
        }}
      />
      <NameSheet open={nameOpen} onName={giveName} />
      <KeySheet question={question} onDone={answerKey} />
      <div className="toast" id="toast" data-shown={String(message.shown)} role="status">
        {message.text}
      </div>
      <DoorScreen
        standing={removed ? null : door}
        onAgain={() => {
          setDoor('waiting')
          setAsking((count) => count + 1)
        }}
      />
      {!door && !removed && <DoorAnswer />}
      <div className="removed" id="removed" role="alert">
        {removed ? t('removed') : ''}
      </div>
    </RemoteContext.Provider>
  )
}
