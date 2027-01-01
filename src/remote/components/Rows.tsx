/** The pieces every list is made of: a row, its small print, its add button, headings and empty states. */
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { ScoreEntry } from '@shared/scoreboard'
import { badgeHue, badgeLetter, clock } from '../lib/format'
import { useRemote, type Mark } from '../remote'
import { Icon } from './Icon'

/** A singer's initial on a disc of their own colour. */
export function Badge({ name }: { name: string }) {
  return (
    <span className="badge" style={{ '--hue': badgeHue(name) } as CSSProperties}>
      {badgeLetter(name)}
    </span>
  )
}

/**
 * One song in a list. `image` is its picture's address; null draws a note in
 * its place, and leaving it out leaves the picture out.
 * Titles come from the internet: they are only ever shown as text.
 */
export function Row({ image, title, meta, trailing }: { image?: string | null; title: string; meta?: ReactNode; trailing?: ReactNode }) {
  return (
    <li>
      {image === undefined ? null : image ? <img className="art" src={image} loading="lazy" alt="" /> : <div className="art blank">♪</div>}
      <div className="text">
        <div className="name">{title}</div>
        {meta}
      </div>
      {trailing}
    </li>
  )
}

/** The round "add" button at the end of a row. It shows a tick for a moment once the song is in the queue. */
export function AddButton({ label, onAdd }: { label: string; onAdd(mark: Mark): void }) {
  const [done, setDone] = useState(false)
  return (
    <button className={done ? 'act done' : 'act'} aria-label={label} onClick={() => onAdd(setDone)}>
      <span>
        <Icon name={done ? 'check' : 'plus'} />
      </span>
    </button>
  )
}

/** A row's small print: whether it can be sung right now, who it is by, how long it is, and its top score. */
export function Credit({ who, seconds, best, tag }: { who?: string; seconds?: number | null; best?: ScoreEntry | null; tag?: 'ready' | 'fresh' }) {
  const { t } = useRemote()
  return (
    <div className="meta">
      {tag && <span className={`tag ${tag}`}>{t(tag)}</span>}
      {who}
      {seconds ? <span className="length">{clock(seconds)}</span> : null}
      {best && <StarScore best={best} />}
    </div>
  )
}

/** "★ 92.431 Mika": the top score on a song and who holds it. */
export function StarScore({ best }: { best: ScoreEntry }) {
  return (
    <span className="best">
      <Icon name="scores" size={13} weight={2} />
      <b>{best.score.toFixed(3)}</b>
      {best.singer}
    </span>
  )
}

/** A line of text that starts a group of rows. */
export function Heading({ text, major = false }: { text: string; major?: boolean }) {
  return <li className={major ? 'head major' : 'head'}>{text}</li>
}

/** What a list says when it has nothing to show. */
export function EmptyState({ heading, detail }: { heading: string; detail: string }) {
  return (
    <li className="empty" style={{ display: 'block' }}>
      <b>{heading}</b>
      {detail}
    </li>
  )
}

/** Placeholder rows shown while YouTube answers. */
export function Waiting({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <li className="waiting" key={`waiting-${index}`}>
      <div className="art" />
      <div className="text">
        <div className="line" style={{ width: `${60 - index * 12}%` }} />
        <div className="line" style={{ width: '30%', marginTop: 8 }} />
      </div>
    </li>
  ))
}
