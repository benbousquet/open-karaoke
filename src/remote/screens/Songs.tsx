import { Fragment, useEffect, useRef, useState } from 'react'
import type { Recommendation } from '@shared/recommend'
import type { LibrarySong, SearchResult } from '@shared/types'
import { AddButton, Credit, EmptyState, Heading, Row, Waiting } from '../components/Rows'
import { coverPath, errorText, thumbnailUrl, type Answers } from '../lib/api'
import { knownIds, newOffers, recommendedGroups } from '../lib/songs'
import { useRemote } from '../remote'

/** What the screen has to show so far; it fills in as the answers arrive. */
interface View {
  /** Whether this is a search (two letters or more) or the plain list. */
  searching: boolean
  /** Songs in the library, ready to sing. */
  ready: LibrarySong[]
  /** With nothing typed: more songs by artists sung lately. */
  groups: Recommendation[]
  /** While searching: what YouTube found, or `null` while it is still looking. */
  offers: SearchResult[] | null
  /** Why the search did not work, if it did not. */
  failure: string | null
}

/**
 * Every song in one place: the ones ready to sing first, then new ones.
 * Typing searches both; with nothing typed, recommendations follow the list.
 *
 * `search.query` is what has been typed; a new `search` object asks again
 * even for the same words (the search key was pressed).
 */
export function Songs({ search, recommended }: { search: { query: string }; recommended(): Promise<Recommendation[]> }) {
  const { state, t, send, add } = useRemote()
  const [view, setView] = useState<View | null>(null)
  const jobs = useRef(state.jobs)
  jobs.current = state.jobs

  // Asked again when the words change and whenever a new song finishes (the count of songs changes).
  useEffect(() => {
    const { query } = search
    // If the singer types on, or leaves, before an answer arrives, that answer is dropped.
    let stale = false
    const show = async (): Promise<void> => {
      const { songs } = await send<Answers['library']>('GET', `library?q=${encodeURIComponent(query)}`)
      if (stale) return
      const known = knownIds(songs, jobs.current)
      const base = { ready: songs, groups: [], failure: null }

      if (query.length < 2) {
        setView({ ...base, searching: false, offers: null })
        const rows = await recommended().catch(() => [])
        if (!stale) setView({ ...base, searching: false, offers: null, groups: recommendedGroups(rows, known) })
        return
      }

      // The songs already here show at once; YouTube takes a few seconds more.
      setView({ ...base, searching: true, offers: null })
      try {
        const { results } = await send<Answers['search']>('GET', `search?q=${encodeURIComponent(query)}`)
        if (!stale) setView({ ...base, searching: true, offers: newOffers(results, known) })
      } catch (error) {
        if (!stale) setView({ ...base, searching: true, offers: null, failure: errorText(error) })
      }
    }
    show().catch(() => undefined)
    return () => {
      stale = true
    }
  }, [search, state.songCount])

  if (!view) return null

  const fresh = (result: SearchResult) => (
    <Row
      key={`new:${result.videoId}`}
      image={thumbnailUrl(result.videoId)}
      title={result.title}
      meta={<Credit who={result.channel} seconds={result.duration} tag="fresh" />}
      trailing={<AddButton label={t('sing', { title: result.title })} onAdd={(mark) => add({ videoId: result.videoId, title: result.title }, result.title, mark)} />}
    />
  )
  const lead = view.ready.length > 0 && (
    <>
      <Heading text={t('readyHead')} />
      {view.ready.map((song) => (
        <Row
          key={`ready:${song.id}`}
          image={song.hasCover ? coverPath(song.id) : null}
          title={song.title}
          meta={<Credit who={song.artist} seconds={song.duration} best={song.best} tag="ready" />}
          trailing={<AddButton label={t('sing', { title: song.title })} onAdd={(mark) => add({ songId: song.id }, song.title, mark)} />}
        />
      ))}
    </>
  )

  if (!view.searching) {
    return (
      <>
        {lead || <EmptyState heading={t('noSongs')} detail={t('noSongsHint')} />}
        {view.groups.length > 0 && <Heading text={t('recommended')} major />}
        {view.groups.map((group) => (
          // One group per artist: their heading, then their songs.
          <Fragment key={`${group.reason}:${group.artist}`}>
            <Heading text={t(group.reason === 'sung' ? 'becauseSung' : 'moreBy', { artist: group.artist })} />
            {group.results.map(fresh)}
          </Fragment>
        ))}
      </>
    )
  }

  return (
    <>
      {lead}
      <Heading text={t('newHead')} />
      {view.failure != null ? (
        <EmptyState heading={t('searchFailed')} detail={view.failure} />
      ) : view.offers == null ? (
        <Waiting count={3} />
      ) : view.offers.length > 0 ? (
        view.offers.map(fresh)
      ) : (
        <EmptyState heading={view.ready.length ? t('nothingMore') : t('nothingFound')} detail={t('nothingFoundHint')} />
      )}
    </>
  )
}
