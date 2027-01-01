import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Recommendation } from '@shared/recommend'
import { SearchIcon } from '../components/Icon'
import { QueueList } from '../components/QueueList'
import type { ScreenId } from '../remote'
import { useRemote } from '../remote'
import { Mic } from './Mic'
import { Picks } from './Picks'
import { Scores } from './Scores'
import { Settings } from './Settings'
import { Songs } from './Songs'
import { Sound } from './Sound'

/** How long typing must pause before the search is run, in ms. */
const TYPING_PAUSE = 450

/**
 * Whichever screen is open, under its title: a search box (Songs only), then
 * either a page of controls (Sound, Microphone, Settings) or a list.
 *
 * The app gives this a new `key` each time a screen is opened, so it always
 * starts clean: an empty search box and a list fetched afresh.
 */
export function Detail({ screen, recommended }: { screen: ScreenId; recommended(): Promise<Recommendation[]> }) {
  const { t } = useRemote()
  const [text, setText] = useState('')
  const [search, setSearch] = useState({ query: '' })
  const field = useRef<HTMLInputElement>(null)
  const typing = useRef(0)
  useEffect(() => () => clearTimeout(typing.current), [])

  const type = (value: string): void => {
    setText(value)
    clearTimeout(typing.current)
    typing.current = window.setTimeout(() => setSearch({ query: value.trim() }), TYPING_PAUSE)
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    field.current?.blur()
    clearTimeout(typing.current)
    setSearch({ query: text.trim() })
  }
  const controls = screen === 'sound' || screen === 'mic' || screen === 'settings'

  return (
    <>
      <form className="field" id="search-form" role="search" hidden={screen !== 'songs'} onSubmit={submit}>
        <SearchIcon />
        <input id="search" ref={field} type="search" enterKeyHint="search" autoComplete="off" placeholder={t('searchSongs')} value={text} onChange={(event) => type(event.target.value)} />
      </form>
      <div id="sound" hidden={!controls}>
        {screen === 'sound' && <Sound />}
        {screen === 'mic' && <Mic />}
        {screen === 'settings' && <Settings />}
      </div>
      {screen === 'queue' ? (
        <QueueList id="list" screen="queue" tip />
      ) : (
        <ul id="list" data-screen={screen}>
          {screen === 'songs' && <Songs search={search} recommended={recommended} />}
          {screen === 'picks' && <Picks />}
          {screen === 'scores' && <Scores />}
        </ul>
      )}
    </>
  )
}
