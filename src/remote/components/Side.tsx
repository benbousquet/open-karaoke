import { useRemote } from '../remote'
import { QueueList } from './QueueList'
import { Badge } from './Rows'

/** The queue column that stays on screen when a tablet is held sideways. */
export function Side() {
  const { state, t } = useRemote()
  const now = state.nowPlaying
  return (
    <aside className="pane side" id="side">
      <h2 id="side-title">{t('queue')}</h2>
      <div className="side-now" id="side-now" hidden={!now}>
        {now && (
          <>
            <Badge name={now.singer} />
            <div className="text">
              <div className="meta">{t('nowSinging')}</div>
              <div className="name">{now.title}</div>
              <div className="meta">{now.singer}</div>
            </div>
          </>
        )}
      </div>
      <QueueList id="side-list" />
    </aside>
  )
}
