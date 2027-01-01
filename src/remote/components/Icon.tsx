/** The remote's drawings: one path each, on a 20 by 20 grid. */

const ICONS = {
  plus: 'M10 4.5v11M4.5 10h11',
  check: 'm4.5 10.5 3.5 3.5 7.5-8',
  remove: 'M5 10h10',
  songs: 'M7.5 14.5V5l8-1.5V13M7.5 14.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM15.5 13a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  find: 'M14.5 9a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM13.2 13.2l3.6 3.6',
  queue: 'M4 5.5h12M4 10h12M4 14.5h7',
  picks: 'M10 16.5s-6-3.6-6-8a3.4 3.4 0 0 1 6-2.1 3.4 3.4 0 0 1 6 2.1c0 4.4-6 8-6 8z',
  sound: 'M3.5 8v4h3l4 3.5v-11L6.5 8zM13.5 7.5a3.5 3.5 0 0 1 0 5M15.5 5.5a6.5 6.5 0 0 1 0 9',
  mic: 'M7.5 5a2.5 2.5 0 0 1 5 0v4a2.5 2.5 0 0 1-5 0zM4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5',
  scores: 'M10 2.8l2.1 4.6 5 .6-3.7 3.4 1 5L10 13.9l-4.4 2.5 1-5L2.9 8l5-.6z',
  settings: 'M4 6h6M14 6h2M4 14h2M10 14h6M12 4v4M8 12v4',
  restart: 'M4.5 10a5.5 5.5 0 1 0 1.8-4.1M4 3.5v3h3',
  pause: 'M7 5v10M13 5v10',
  resume: 'M6.5 4.5v11l9-5.5z',
  stop: 'M5.5 5.5h9v9h-9z',
  next: 'M5 4.5v11l8-5.5zM15 4.5v11',
} as const

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 18, weight = 2.2 }: { name: IconName; size?: number; weight?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  )
}

/** The app's mark: a gold galaxy, as on the app icon. */
export function BrandMark() {
  return (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <g transform="rotate(28 10 10)">
        <path d="M10 1.2l4.1 2.4v4.7L10 10.7 5.9 8.3V3.6z M10 3.1L7.5 4.5v2.9L10 8.8l2.5-1.4V4.5z" fillRule="evenodd" />
        <path d="M8 10.9h4l-.3 1.5H8.3z" />
        <path d="M8.6 13h2.8L10.3 19.2h-.6z" />
      </g>
      <circle cx="3.4" cy="5.2" r="0.9" />
      <circle cx="16.6" cy="13.4" r="0.8" />
      <circle cx="4.6" cy="14.6" r="0.6" />
    </svg>
  )
}

export function BackIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4.5 6.5 10l5.5 5.5" />
    </svg>
  )
}

export function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.2 13.2 3.6 3.6" />
    </svg>
  )
}

/** A turning arrow with "10" inside it: the same sign the computer uses for skipping. */
export function SkipIcon({ back }: { back: boolean }) {
  return (
    <span className="skip-icon">
      <svg width="30" height="30" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <g transform={back ? undefined : 'translate(26 0) scale(-1 1)'}>
          <path d="M13 5.2a8.8 8.8 0 1 1-7.9 4.9" />
          <path d="M16 2.2 12.8 5.2 16 8.2" />
        </g>
        <text x="13" y="17.6" textAnchor="middle" fontSize="8.6" fontWeight="700" fill="currentColor" stroke="none">
          10
        </text>
      </svg>
    </span>
  )
}
