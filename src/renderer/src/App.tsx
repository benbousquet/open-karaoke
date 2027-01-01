import { DEFAULT_SCORING } from '@shared/scoring'
import { t } from '@shared/i18n'
import { useLanguage } from './useLanguage'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppState, LoadedSong, UpdateStatus } from '@shared/types'
import { chooseMics, listMics, loadMicDevices, MIC_CHANGED } from './audio/micDevice'
import { efficiencyChoice, efficiencyOffered, noteEfficiencyOffered, setEfficiency, useEffects } from './efficiency'
import { BrandMascot, BrandWordmark, ConstellationIcon, GearIcon, HistoryIcon, HomeIcon, LibraryIcon, PracticeIcon, WaveIcon } from './icons'
import { RailVersion } from './RailVersion'
import { Sky } from './Sky'
import { Stage } from './stage/Stage'
import { EditorView } from './views/EditorView'
import { FindSongs, type FindSongsHandle } from './views/FindSongs'
import { GalaxyView } from './views/GalaxyView'
import { HistoryView } from './views/HistoryView'
import { HomeView } from './views/HomeView'
import { LibraryView } from './views/LibraryView'
import { MicSetup } from './views/MicSetup'
import { DoorCard } from './views/DoorCard'
import { PracticeView } from './views/PracticeView'
import { PracticeRoom } from './practice/PracticeRoom'
import { QueuePanel } from './views/QueuePanel'
import { WatchPartyLayer } from './views/WatchParty'
import { SettingsView } from './views/SettingsView'
import { WarmupView } from './views/WarmupView'
import { needsSetup, Welcome } from './views/Welcome'

type View = 'home' | 'songs' | 'galaxy' | 'warmup' | 'practice' | 'history' | 'settings'

const EMPTY: AppState = { queue: [], nowPlaying: null, library: [], jobs: [], stage: { phase: 'idle', music: 1, guide: 0, key: 0, time: 0, duration: 0 }, mics: [], micIds: [], scoring: DEFAULT_SCORING, cloud: true, sharedCharts: false, efficiency: efficiencyChoice(), phones: [] }

export function App() {
  const [state, setState] = useState<AppState>(EMPTY)
  const [view, setView] = useState<View>('home')
  const [singer, setSinger] = useState(() => localStorage.getItem('singer') ?? '')
  const [song, setSong] = useState<LoadedSong | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [micSetup, setMicSetup] = useState(false)
  // The song open in the editor, by id.
  const [editing, setEditing] = useState<string | null>(null)
  const closeEditor = useCallback(() => setEditing(null), [])
  // The song open in the practice room, and the one being fetched for it.
  const [practising, setPractising] = useState<LoadedSong | null>(null)
  const [openingPractice, setOpeningPractice] = useState<string | null>(null)
  const closePractice = useCallback(() => setPractising(null), [])
  // The first-time setup: shown until it has been finished or skipped once, and again on request.
  const [welcome, setWelcome] = useState<'first' | 'again' | null>(() => (needsSetup() ? 'first' : null))
  const browser = useRef<FindSongsHandle>(null)
  // The YouTube browser opens from the Songs page, and keeps its place once opened.
  const [browsing, setBrowsing] = useState(false)
  const [browserOpened, setBrowserOpened] = useState(false)
  const language = useLanguage() // re-renders every screen when the language changes

  useEffect(() => {
    void window.utabako.getState().then(setState)
    return window.utabako.onState(setState)
  }, [])

  useEffect(() => localStorage.setItem('singer', singer), [singer])

  // Efficiency mode: every screen asks `effects()` what to draw, and the styles read it off the page.
  // (`?.`-style care: a main process from before the mode existed sends no such field, which reads as off.)
  useLayoutEffect(() => {
    if (state !== EMPTY) setEfficiency(state.efficiency)
  }, [state])
  const look = useEffects()
  // A song that the computer could not keep up with: once it is over, the mode is offered. Once, ever.
  const [offer, setOffer] = useState(false)
  const struggled = useCallback(() => {
    if (efficiencyChoice().on || efficiencyOffered()) return
    noteEfficiencyOffered()
    setOffer(true)
  }, [])

  // A newer version on its way in: the rail says so while it downloads.
  // (`?.` because a window left open across an update may have an older bridge without these.)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void window.utabako.getUpdate?.().then(setUpdate)
    return window.utabako.onUpdate?.(setUpdate)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  /** Run an action and show its error, if any, as a notice. */
  const attempt = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await action()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setNotice(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      return undefined
    }
  }, [])

  const openStage = useCallback((loaded: LoadedSong | null | undefined) => {
    if (!loaded) return
    browser.current?.pausePlayback()
    setSong(loaded)
  }, [])

  const startNext = useCallback(async () => {
    const loaded = await attempt(() => window.utabako.startNext())
    if (loaded === null) setNotice(t('notice.nothingReady'))
    openStage(loaded)
    return Boolean(loaded)
  }, [attempt, openStage])

  const singNow = useCallback(
    async (songId: string) => openStage(await attempt(() => window.utabako.singNow(songId, singer))),
    [attempt, openStage, singer],
  )

  const openPractice = useCallback(
    async (songId: string) => {
      setOpeningPractice(songId)
      browser.current?.pausePlayback()
      const loaded = await attempt(() => window.utabako.openPractice(songId))
      setOpeningPractice(null)
      if (loaded) setPractising(loaded)
    },
    [attempt],
  )

  const closeStage = useCallback(() => {
    setSong(null)
    void window.utabako.finishSong()
  }, [])

  // "Next singer" on a phone remote works whether or not a song is on.
  // (`?.` because a window left open across an update may have an older bridge without it.)
  useEffect(() => window.utabako.onRemoteCommand?.((command) => command === 'next' && void startNext()), [startNext])

  // Tell the main process (and through it, tablets) which microphones there are
  // and which is in use; and switch when a tablet picks another.
  useEffect(() => {
    const report = () => void listMics().then((mics) => window.utabako.reportMics?.(mics, loadMicDevices()))
    report()
    navigator.mediaDevices.addEventListener('devicechange', report)
    window.addEventListener(MIC_CHANGED, report)
    const stop = window.utabako.onMicSelect?.((deviceIds) => chooseMics(deviceIds))
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', report)
      window.removeEventListener(MIC_CHANGED, report)
      stop?.()
    }
  }, [])

  const readyCount = state.queue.filter((item) => item.status === 'ready').length

  return (
    <div className="app">
      <Sky plain={view === 'galaxy'} japanese={language === 'ja'} look={look.sky} />
      <nav className="rail">
        {/* The mascot with the name; where the sidebar is too narrow for the name to be read, the mascot alone. */}
        <div className="brand">
          <BrandWordmark />
          <BrandMascot />
        </div>
        <button className="rail-link" aria-current={view === 'home' ? 'page' : undefined} onClick={() => setView('home')}>
          <HomeIcon />
          {t('nav.home')}
        </button>
        <button
          className="rail-link"
          aria-current={view === 'songs' ? 'page' : undefined}
          onClick={() => {
            setView('songs')
            setBrowsing(false)
          }}
        >
          <LibraryIcon />
          {t('nav.songs')}
          <span className="count">{state.library.length}</span>
        </button>
        <button className="rail-link" aria-current={view === 'galaxy' ? 'page' : undefined} onClick={() => setView('galaxy')}>
          <ConstellationIcon />
          {t('nav.galaxy')}
        </button>
        <button className="rail-link" aria-current={view === 'warmup' ? 'page' : undefined} onClick={() => setView('warmup')}>
          <WaveIcon />
          {t('nav.warmup')}
        </button>
        <button className="rail-link" aria-current={view === 'practice' ? 'page' : undefined} onClick={() => setView('practice')}>
          <PracticeIcon />
          {t('nav.practice')}
        </button>
        <button className="rail-link" aria-current={view === 'history' ? 'page' : undefined} onClick={() => setView('history')}>
          <HistoryIcon />
          {t('nav.history')}
        </button>
        <div className="rail-space" />
        {state.jobs.length > 0 && (
          <div className="rail-jobs">
            <span className="spinner" />
            {state.jobs.length === 1 ? t('jobs.one') : t('jobs.many', { n: state.jobs.length })}
          </div>
        )}
        {update && (
          <div className="rail-jobs rail-update" role="status">
            {update.state === 'downloading' && <span className="spinner" />}
            <span>{t(update.state === 'downloading' ? 'update.downloading' : 'update.ready', { version: update.version })}</span>
            {update.state === 'downloading' && update.share != null && <b>{Math.round(update.share * 100)}%</b>}
          </div>
        )}
        <button className="rail-link" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => setView('settings')}>
          <GearIcon />
          {t('nav.settings')}
        </button>
        <RailVersion />
      </nav>

      <main className="main" data-view={view}>
        {/* Drawn only while it is open: it turns over by itself. */}
        {view === 'home' && (
          <div className="view">
            <HomeView
              state={state}
              singer={singer}
              attempt={attempt}
              onSing={singNow}
              onNotice={setNotice}
              onSongs={() => {
                setView('songs')
                setBrowsing(false)
              }}
            />
          </div>
        )}
        <div className="view" hidden={view !== 'songs' || browsing}>
          <LibraryView
            state={state}
            loading={state === EMPTY}
            singer={singer}
            attempt={attempt}
            onSing={singNow}
            onEdit={setEditing}
            onNotice={setNotice}
            onBrowse={() => {
              setBrowserOpened(true)
              setBrowsing(true)
            }}
          />
        </div>
        {browserOpened && (
          <div className="view" hidden={view !== 'songs' || !browsing}>
            <FindSongs ref={browser} singer={singer} attempt={attempt} onAdded={setNotice} onBack={() => setBrowsing(false)} />
          </div>
        )}
        {/* Drawn only while it is open: it animates, and nothing needs it to keep its place. */}
        {view === 'galaxy' && (
          <div className="view">
            <GalaxyView
              state={state}
              singer={singer}
              attempt={attempt}
              onSing={singNow}
              onNotice={setNotice}
              onSongs={() => {
                setView('songs')
                setBrowsing(false)
              }}
            />
          </div>
        )}
        {/* Open only while it is in use: it holds the microphone. Closed for a song, which needs the microphone itself. */}
        {view === 'warmup' && !song && (
          <div className="view">
            <WarmupView
              singer={singer}
              onSongs={() => {
                setView('songs')
                setBrowsing(false)
              }}
            />
          </div>
        )}
        {view === 'practice' && (
          <div className="view">
            <PracticeView
              library={state.library}
              opening={openingPractice}
              onOpen={(songId) => void openPractice(songId)}
              onSongs={() => {
                setView('songs')
                setBrowsing(false)
              }}
            />
          </div>
        )}
        {/* Drawn only while it is open and no song is on: it reads the list afresh each time, so a song just sung is in it. */}
        {view === 'history' && !song && (
          <div className="view">
            <HistoryView library={state.library} attempt={attempt} onNotice={setNotice} />
          </div>
        )}
        <div className="view" hidden={view !== 'settings'} data-language={language}>
          <SettingsView door={state.door} scoring={state.scoring ?? DEFAULT_SCORING} cloud={state.cloud !== false} sharedCharts={state.sharedCharts === true} efficiency={state.efficiency ?? { on: false }} onMicSetup={() => setMicSetup(true)} onSetup={() => setWelcome('again')} />
        </div>
      </main>

      <QueuePanel state={state} singer={singer} onSinger={setSinger} readyCount={readyCount} onStart={startNext} onMicSetup={() => setMicSetup(true)} />

      {micSetup && <MicSetup onClose={() => setMicSetup(false)} />}
      {/* Someone asking to join (the waiting room): over everything, the singing screen included. */}
      <DoorCard door={state.door} />
      {editing && !song && <EditorView songId={editing} attempt={attempt} onNotice={setNotice} onClose={closeEditor} />}
      {welcome && (
        <Welcome
          singer={singer}
          onSinger={setSinger}
          scoring={state.scoring ?? DEFAULT_SCORING}
          again={welcome === 'again'}
          onDone={(finished) => {
            // Closing a setup opened from Settings leaves you where you were.
            const stay = welcome === 'again' && !finished
            setWelcome(null)
            if (stay) return
            setBrowsing(false)
            setView('songs')
            // "Find a song" ends with the cursor in the search field, ready to type.
            if (finished) setTimeout(() => document.querySelector<HTMLInputElement>('.view:not([hidden]) input[type="search"]')?.focus(), 60)
          }}
        />
      )}

      {/* Offered, never taken: the mode is only ever switched on by someone pressing the button. */}
      {offer && !song && (
        <div className="scrim" onClick={() => setOffer(false)}>
          <div className="dialog" role="alertdialog" aria-label={t('efficiency.offerTitle')} onClick={(event) => event.stopPropagation()}>
            <h2>{t('efficiency.offerTitle')}</h2>
            <p className="dialog-text">{t('efficiency.offer')}</p>
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setOffer(false)}>
                {t('efficiency.offerNo')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  setOffer(false)
                  void window.utabako.setEfficiency?.(true)
                }}
              >
                {t('efficiency.offerYes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      {/* The practice room holds the microphone: it closes for a song, which needs the microphone itself. */}
      {practising && !song && view === 'practice' && <PracticeRoom key={practising.manifest.id} song={practising} onClose={closePractice} />}

      {song && (
        <Stage
          key={`${song.manifest.id}-${state.nowPlaying?.id ?? ''}`}
          song={song}
          singer={state.nowPlaying?.singer ?? singer}
          queue={state.queue}
          entryId={state.nowPlaying?.id ?? null}
          startKey={state.nowPlaying?.key ?? 0}
          best={state.library.find((entry) => entry.id === song.manifest.id)?.best ?? null}
          mode={state.scoring ?? DEFAULT_SCORING}
          onNext={startNext}
          onClose={closeStage}
          onStruggling={struggled}
        />
      )}

      {/* Over everything, the singing screen included: the sign that this window is being shared, and the party's dialog. */}
      <WatchPartyLayer cloud={state.cloud !== false} />
    </div>
  )
}

export type Attempt = <T>(action: () => Promise<T>) => Promise<T | undefined>
