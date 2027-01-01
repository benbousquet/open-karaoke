import { AddButton, EmptyState, Row } from '../components/Rows'
import { coverPath, thumbnailUrl } from '../lib/api'
import { pickId } from '../lib/storage'
import { useRemote } from '../remote'

/** The songs this phone has added before, newest first, each one tap from the queue again. */
export function Picks() {
  const { t, picks, add } = useRemote()
  if (!picks.length) return <EmptyState heading={t('noPicks')} detail={t('noPicksHint')} />
  return picks.map((pick) => (
    <Row
      key={pickId(pick)}
      image={pick.videoId ? thumbnailUrl(pick.videoId) : coverPath(pick.songId ?? '')}
      title={pick.title}
      trailing={
        <AddButton
          label={t('sing', { title: pick.title })}
          onAdd={(mark) => add(pick.songId ? { songId: pick.songId } : { videoId: pick.videoId ?? '', title: pick.title }, pick.title, mark)}
        />
      }
    />
  ))
}
