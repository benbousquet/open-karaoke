import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { RemoteKey } from '../lib/words'
import type { Watcher, WatchState } from '../lib/watch'
import { useRemote } from '../remote'
import { DrawnStage } from './DrawnStage'

/** What to say where there is no picture, for each state that has none. */
const MESSAGE: Partial<Record<WatchState, RemoteKey>> = {
  connecting: 'watchConnecting',
  blocked: 'watchBlocked',
  over: 'watchOver',
  full: 'watchFull',
  removed: 'watchRemoved',
  unsupported: 'watchUnsupported',
}

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

/**
 * The party's picture, above the remote: the host's karaoke window, live.
 *
 * It sits at the top of the page for as long as the page is open, whichever
 * of the remote's screens is showing underneath, so watching and joining in
 * (queueing a song, the controls) happen in one place.
 *
 * Nothing starts until the viewer taps: a browser only lets sound play after
 * a tap, and a viewer should choose to watch.
 */
export function WatchDock({ watcher }: { watcher: Watcher }) {
  const { t } = useRemote()
  const view = useSyncExternalStore(watcher.subscribe, watcher.read)
  const video = useRef<FullscreenVideo>(null)
  const screen = useRef<HTMLDivElement>(null)
  /** The browser would only start the picture without its sound: one more tap turns the sound on. */
  const [silenced, setSilenced] = useState(false)

  useEffect(() => {
    watcher.attach(video.current)
    return () => watcher.attach(null)
  }, [watcher])

  useEffect(() => {
    const element = video.current
    if (!element || element.srcObject === view.stream) return
    element.srcObject = view.stream
    if (!view.stream) return
    element.muted = false
    void element.play().catch(() => {
      // Not allowed to start with sound (some phones): start silent, and offer the sound.
      element.muted = true
      setSilenced(true)
      void element.play().catch(() => undefined)
    })
  }, [view.stream])

  // Closing the page lets the host's computer know at once.
  useEffect(() => {
    const leave = (): void => watcher.leave(true)
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [watcher])

  const unmute = (): void => {
    if (!video.current) return
    video.current.muted = false
    void video.current.play().catch(() => undefined)
    setSilenced(false)
  }
  const fullscreen = (): void => {
    // A screen drawn here is the page's own: the box it is drawn in fills the screen, not the (unseen) player of the sound.
    if (view.kind === 'drawn') return void screen.current?.requestFullscreen?.().catch(() => undefined)
    const element = video.current
    if (!element) return
    if (element.requestFullscreen) void element.requestFullscreen().catch(() => undefined)
    else element.webkitEnterFullscreen?.() // iPhone
  }

  const showing = view.state === 'live' || view.state === 'lost'
  const drawn = view.kind === 'drawn'
  const message = MESSAGE[view.state]
  const delay = view.delayMs == null ? '' : t(view.approximate ? 'watchDelayAbout' : 'watchDelay', { ms: view.delayMs })

  return (
    <section className="watch-dock" data-state={view.state} data-kind={view.kind} aria-label={t('watchJoin')}>
      <div className="watch-screen" ref={screen}>
        {/* For a screen drawn here this element is only the sound's player, and is never seen. */}
        <video ref={video} playsInline autoPlay hidden={!showing || !view.stream || drawn} />
        {showing && drawn && view.feed && <DrawnStage feed={view.feed} />}
        {view.state === 'idle' && (
          <div className="watch-card">
            <p>{t('watchJoinHint')}</p>
            <button className="go" id="watch-join" onClick={() => watcher.join('picture')}>
              {t('watchJoin')}
            </button>
            <button className="watch-drawn" id="watch-join-drawn" onClick={() => watcher.join('drawn')}>
              {t('watchJoinDrawn')}
            </button>
            <p className="watch-small">{t('watchDrawnHint')}</p>
          </div>
        )}
        {message && (
          <div className="watch-card" role="status">
            <p>{t(message)}</p>
            {(view.state === 'blocked' || view.state === 'full') && (
              <button className="go" onClick={() => watcher.join()}>
                {t('watchRetry')}
              </button>
            )}
          </div>
        )}
        {showing && silenced && (
          <button className="go watch-sound" onClick={unmute}>
            {t('watchSound')}
          </button>
        )}
      </div>
      {showing && (
        <div className="watch-bar">
          <span className="watch-status" id="watch-status" role="status">
            <i aria-hidden="true" />
            {view.state === 'lost' ? t('watchLost') : delay ? `${t('watchLive')} · ${delay}` : t('watchLive')}
          </span>
          {(!drawn || typeof document.documentElement.requestFullscreen === 'function') && <button onClick={fullscreen}>{t('watchFullscreen')}</button>}
          <button onClick={() => watcher.leave()}>{t('watchLeave')}</button>
        </div>
      )}
    </section>
  )
}
