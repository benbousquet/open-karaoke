import type { CSSProperties } from 'react'
import { BrandMark, Icon } from '../components/Icon'
import { NowPlaying } from '../components/NowPlaying'
import { Badge } from '../components/Rows'
import { SCREENS, useRemote, type ScreenId } from '../remote'

/**
 * The remote's home: who is holding this phone, the song in progress, and a
 * tile for each thing you can do. On a tablet it is the sidebar, and the tile
 * of the screen that is open is marked.
 */
export function Home({ singer, current, onName, onOpen }: { singer: string; current: ScreenId | null; onName(): void; onOpen(screen: ScreenId): void }) {
  const { state, t } = useRemote()
  return (
    <section className="pane home">
      <div className="top">
        <div className="brand">
          <i>
            <BrandMark />
          </i>
          Open Karaoke
        </div>
        <button className="pill me" id="me" onClick={onName}>
          <Badge name={singer || '?'} />
          <span id="me-name">{singer || t('name')}</span>
        </button>
      </div>

      <NowPlaying />

      <div className="tiles" id="tiles">
        {SCREENS.map(({ id, hue }) => (
          <button className="tile" data-id={id} aria-current={current === id} style={{ '--hue': hue } as CSSProperties} key={id} onClick={() => onOpen(id)}>
            <span className="glyph">
              <Icon name={id} size={24} weight={1.8} />
            </span>
            <span>
              <b>{t(id)}</b>
              <small>{t(`${id}Hint`)}</small>
            </span>
            {id === 'queue' && state.queue.length > 0 && <span className="dot">{state.queue.length}</span>}
          </button>
        ))}
      </div>
    </section>
  )
}
