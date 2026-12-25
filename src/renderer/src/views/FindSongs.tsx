import { t } from '@shared/i18n'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { parseYouTubeUrl } from '@shared/youtube'
import type { Attempt } from '../App'
import { BackIcon, ForwardIcon, HomeIcon, PlusIcon } from '../icons'

const HOME = 'https://www.youtube.com/'
const PAUSE_SCRIPT = "document.querySelectorAll('video').forEach((v) => v.pause())"

/** The few methods of Electron's <webview> element used here. */
interface Webview extends HTMLElement {
  getURL(): string
  getTitle(): string
  canGoBack(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  loadURL(url: string): Promise<void>
  executeJavaScript(code: string): Promise<unknown>
}

export interface FindSongsHandle {
  pausePlayback(): void
}

interface Props {
  singer: string
  attempt: Attempt
  onAdded(message: string): void
  /** Return to the list of songs. */
  onBack(): void
}

interface Draft {
  url: string
  thumbnail: string | null
  title: string
  artist: string
  /** Still reading the song's details from the video. */
  loading: boolean
  /** The user typed their own title or artist. */
  edited: boolean
}

/** YouTube in a pane, with a button that turns the open video into a karaoke song. */
export const FindSongs = forwardRef<FindSongsHandle, Props>(function FindSongs({ singer, attempt, onAdded, onBack }, ref) {
  const webview = useRef<Webview>(null)
  const [url, setUrl] = useState(HOME)
  const [draft, setDraft] = useState<Draft | null>(null)
  const videoId = parseYouTubeUrl(url)

  const pausePlayback = () => void webview.current?.executeJavaScript(PAUSE_SCRIPT).catch(() => undefined)
  useImperativeHandle(ref, () => ({ pausePlayback }))

  useEffect(() => {
    const view = webview.current
    if (!view) return
    const update = () => setUrl(view.getURL())
    const events = ['did-navigate', 'did-navigate-in-page', 'dom-ready']
    events.forEach((name) => view.addEventListener(name, update))
    return () => events.forEach((name) => view.removeEventListener(name, update))
  }, [])

  const begin = () => {
    const view = webview.current
    if (!view || !videoId) return
    pausePlayback()
    const fallback = view.getTitle().replace(/ - YouTube$/, '')
    const start: Draft = {
      url,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      title: fallback,
      artist: '',
      loading: true,
      edited: false,
    }
    setDraft(start)
    void attempt(() => window.utabako.videoInfo(url)).then((info) => {
      setDraft((current) => {
        if (!current || current.url !== start.url) return current
        if (!info || current.edited) return { ...current, loading: false }
        return { ...current, loading: false, title: info.title, artist: info.artist, thumbnail: info.thumbnail ?? current.thumbnail }
      })
    })
  }

  const submit = async (libraryOnly: boolean) => {
    if (!draft) return
    const added = await attempt(async () => {
      await window.utabako.addVideo({
        url: draft.url,
        singer,
        thumbnail: draft.thumbnail,
        libraryOnly,
        title: draft.title.trim(),
        artist: draft.artist.trim(),
        // Only names the user typed are binding. Otherwise the processor may
        // replace our guess with the name it finds in the lyrics database.
        namesEdited: draft.edited,
      })
      return true
    })
    if (!added) return
    onAdded(t(libraryOnly ? 'find.addedLibrary' : 'find.addedQueue', { title: draft.title }))
    setDraft(null)
  }

  const edit = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch, edited: true } : current))

  return (
    <div className="find">
      <div className="toolbar">
        <button className="secondary back-to-songs" onClick={onBack}>
          <BackIcon />
          {t('nav.songs')}
        </button>
        <span className="toolbar-gap" />
        <button className="icon tool" aria-label={t('find.back')} onClick={() => webview.current?.goBack()}>
          <BackIcon />
        </button>
        <button className="icon tool" aria-label={t('find.forward')} onClick={() => webview.current?.goForward()}>
          <ForwardIcon />
        </button>
        <button className="icon tool" aria-label={t('find.home')} onClick={() => void webview.current?.loadURL(HOME)}>
          <HomeIcon />
        </button>
        <div className="address">{url.replace(/^https:\/\/(www\.)?/, '')}</div>
        <button className="primary" disabled={!videoId} onClick={begin}>
          {videoId && <PlusIcon />}
          {videoId ? t('find.make') : t('find.openFirst')}
        </button>
      </div>

      <webview ref={webview as never} className="browser" src={HOME} partition="persist:youtube" />

      {draft && (
        <div className="scrim" onClick={() => setDraft(null)}>
          <form
            className="dialog sheet"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault()
              void submit(false)
            }}
          >
            <h2>{t('sheet.title')}</h2>
            <div className="sheet-body">
              {draft.thumbnail && <img className="sheet-thumb" src={draft.thumbnail} alt="" />}
              <div className="fields">
                <label>
                  {t('sheet.songTitle')}
                  <input value={draft.title} onChange={(event) => edit({ title: event.target.value })} autoFocus />
                </label>
                <label>
                  {t('sheet.artist')}
                  <input value={draft.artist} placeholder={draft.loading ? t('sheet.reading') : ''} onChange={(event) => edit({ artist: event.target.value })} />
                </label>
                <p className="hint">
                  {draft.loading ? t('sheet.working') : t('sheet.hint')}
                </p>
              </div>
            </div>
            <div className="sheet-actions">
              <button type="button" className="ghost" onClick={() => setDraft(null)}>
                {t('common.cancel')}
              </button>
              <button type="button" className="secondary" disabled={!draft.title.trim()} onClick={() => void submit(true)}>
                {t('sheet.save')}
              </button>
              <button type="submit" className="primary" disabled={!draft.title.trim()}>
                {singer ? t('sheet.addFor', { name: singer }) : t('sheet.add')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
})
