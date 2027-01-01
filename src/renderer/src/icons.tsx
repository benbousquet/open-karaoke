import brandIcon from './assets/brand/icon.png'
import brandMascot from './assets/brand/mascot.webp'
import brandWordmark from './assets/brand/wordmark.webp'
import type { ReactNode } from 'react'

/** Small line icons, drawn on a 20-unit grid with one stroke weight. */
function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export const SearchIcon = () => (
  <Icon>
    <circle cx="9" cy="9" r="5.5" />
    <path d="m13.2 13.2 3.6 3.6" />
  </Icon>
)
export const CompassIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="7.2" />
    <path d="m12.8 7.2-1.6 4-4 1.6 1.6-4z" />
  </Icon>
)
export const LibraryIcon = () => (
  <Icon>
    <path d="M7.5 14.5V5l8-1.5V13" />
    <circle cx="5.5" cy="14.5" r="2" />
    <circle cx="13.5" cy="13" r="2" />
  </Icon>
)
/** Three stars joined up: the galaxy of songs. */
export const ConstellationIcon = () => (
  <Icon>
    <path d="m6.2 13.3 3.2-5.2M11.4 7.9l3.6 3.4" />
    <circle cx="5" cy="15" r="1.7" />
    <circle cx="10.4" cy="6" r="1.7" />
    <circle cx="16" cy="12.6" r="1.7" />
  </Icon>
)
/** A voice rising and falling: the warm-ups. */
export const WaveIcon = () => (
  <Icon>
    <path d="M2.5 10c1.6 0 1.9-4.5 3.5-4.5S8 14.5 10 14.5s2.2-9 4-9 1.9 4.5 3.5 4.5" />
  </Icon>
)
/** A pencil: change this by hand. */
export const PencilIcon = () => (
  <Icon size={16}>
    <path d="M3.5 16.5 4.4 13 13.6 3.8a1.6 1.6 0 0 1 2.3 0l.3.3a1.6 1.6 0 0 1 0 2.3L7 15.6z" />
    <path d="m12.2 5.2 2.6 2.6" />
  </Icon>
)
export const MicIcon = () => (
  <Icon>
    <rect x="7.5" y="2.5" width="5" height="9" rx="2.5" />
    <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" />
  </Icon>
)
export const PlusIcon = () => (
  <Icon>
    <path d="M10 4.5v11M4.5 10h11" />
  </Icon>
)
export const BackIcon = () => (
  <Icon>
    <path d="M12 4.5 6.5 10l5.5 5.5" />
  </Icon>
)
export const ForwardIcon = () => (
  <Icon>
    <path d="m8 4.5 5.5 5.5L8 15.5" />
  </Icon>
)
export const HomeIcon = () => (
  <Icon>
    <path d="M3.5 9.5 10 4l6.5 5.5V16h-4v-4h-5v4h-4z" />
  </Icon>
)
export const UpIcon = () => (
  <Icon size={14}>
    <path d="M4.5 12 10 6.5l5.5 5.5" />
  </Icon>
)
export const DownIcon = () => (
  <Icon size={14}>
    <path d="m4.5 8 5.5 5.5L15.5 8" />
  </Icon>
)
export const CloseIcon = () => (
  <Icon size={14}>
    <path d="m5 5 10 10M15 5 5 15" />
  </Icon>
)
export const FolderIcon = () => (
  <Icon size={16}>
    <path d="M2.5 6.5v8a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H10L8.3 5H3.5a1 1 0 0 0-1 1z" />
  </Icon>
)
export const TrashIcon = () => (
  <Icon size={16}>
    <path d="M4 6h12M8 6V4.5h4V6M5.5 6l.7 9.5h7.6l.7-9.5" />
  </Icon>
)
export const ImportIcon = () => (
  <Icon size={16}>
    <path d="M10 3v9.5M6 9l4 4 4-4M3.5 13.5v2a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-2" />
  </Icon>
)
export const GearIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="2.6" />
    <path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" />
  </Icon>
)
/**
 * The app's mark: the mascot, a long-tailed tit singing into a microphone.
 * The art is in build/brand/; scripts/brand/make.cjs makes this picture and the app icon from it.
 */
export const BrandMark = () => <img src={brandIcon} alt="" draggable={false} />
/** The mascot alone, for where there is no room for the name. */
export const BrandMascot = () => <img className="brand-mascot" src={brandMascot} alt="Open Karaoke" draggable={false} />
/** The mascot with the app's name beside it: what sits at the top of the sidebar. */
export const BrandWordmark = () => <img className="brand-wordmark" src={brandWordmark} alt="Open Karaoke" draggable={false} />
/**
 * The mark the app had when it was drawn as a spiral galaxy seen at a tilt. The same spiral, in colour,
 * was the app icon then.
 */
export const GalaxyIcon = () => (
  <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <path d="M13.55 8.42C13.98 8.45 14.2 8.99 14.32 9.4C14.45 9.8 14.47 10.33 14.3 10.84C14.14 11.34 13.8 11.94 13.34 12.44C12.88 12.95 12.23 13.47 11.53 13.87C10.83 14.27 9.99 14.64 9.15 14.85C8.32 15.07 7.37 15.2 6.51 15.17C5.65 15.13 4.73 14.97 3.99 14.64C3.24 14.3 2.52 13.81 2.05 13.18C1.57 12.55 1.2 11.73 1.14 10.86C1.08 9.98 1.2 8.91 1.66 7.9C2.12 6.89 3.78 4.76 3.89 4.79C4.01 4.82 2.6 7.08 2.35 8.07C2.09 9.07 2.15 9.99 2.36 10.74C2.56 11.49 3.05 12.11 3.58 12.57C4.1 13.02 4.82 13.31 5.49 13.47C6.16 13.64 6.94 13.63 7.6 13.55C8.26 13.48 8.93 13.25 9.47 13.02C10.02 12.78 10.49 12.44 10.84 12.13C11.2 11.82 11.43 11.47 11.6 11.17C11.78 10.88 11.84 10.61 11.89 10.37C11.94 10.13 11.93 9.92 11.9 9.73C11.88 9.54 11.47 9.44 11.74 9.22C12.02 9 13.12 8.39 13.55 8.42Z" />
    <path d="M6.45 11.58C6.02 11.55 5.8 11.01 5.68 10.6C5.55 10.2 5.53 9.67 5.7 9.16C5.86 8.66 6.2 8.06 6.66 7.56C7.12 7.05 7.77 6.53 8.47 6.13C9.17 5.73 10.01 5.36 10.85 5.15C11.68 4.93 12.63 4.8 13.49 4.83C14.35 4.87 15.27 5.03 16.01 5.36C16.76 5.7 17.48 6.19 17.95 6.82C18.43 7.45 18.8 8.27 18.86 9.14C18.92 10.02 18.8 11.09 18.34 12.1C17.88 13.11 16.22 15.24 16.11 15.21C15.99 15.18 17.4 12.92 17.65 11.93C17.91 10.93 17.85 10.01 17.64 9.26C17.44 8.51 16.95 7.89 16.42 7.43C15.9 6.98 15.18 6.69 14.51 6.53C13.84 6.36 13.06 6.37 12.4 6.45C11.74 6.52 11.07 6.75 10.53 6.98C9.98 7.22 9.51 7.56 9.16 7.87C8.8 8.18 8.57 8.53 8.4 8.83C8.22 9.12 8.16 9.39 8.11 9.63C8.06 9.87 8.07 10.08 8.1 10.27C8.12 10.46 8.53 10.56 8.26 10.78C7.98 11 6.88 11.61 6.45 11.58Z" />
    <ellipse cx="10" cy="10" rx="2.7" ry="2" transform="rotate(-24 10 10)" />
  </svg>
)
/** The mark of whoever holds a song's top score. */
export const StarIcon = () => (
  <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <path d="M10 1.8l2.3 5.1 5.5.6-4.1 3.8 1.1 5.5L10 14l-4.8 2.8 1.1-5.5L2.2 7.5l5.5-.6z" />
  </svg>
)

export const PersonIcon = () => (
  <Icon>
    <circle cx="10" cy="6.8" r="3.3" />
    <path d="M3.5 17c.6-3.4 3.2-5.2 6.5-5.2s5.9 1.8 6.5 5.2" />
  </Icon>
)

export const PhoneIcon = () => (
  <Icon>
    <rect x="5.5" y="2" width="9" height="16" rx="2.2" />
    <path d="M9 15.2h2" />
  </Icon>
)

export const GlobeIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="7.5" />
    <path d="M2.5 10h15M10 2.5c2.4 2.2 2.4 12.8 0 15M10 2.5c-2.4 2.2-2.4 12.8 0 15" />
  </Icon>
)

export const SpeakerIcon = () => (
  <Icon>
    <path d="M3 8v4h3l4 3.5v-11L6 8z" />
    <path d="M13 7.5a3.5 3.5 0 0 1 0 5M15 5a7 7 0 0 1 0 10" />
  </Icon>
)

/** A sparkle: polishing a cover. */
export const SparkleIcon = () => (
  <Icon>
    <path d="M8.5 3.5l1.3 3.7 3.7 1.3-3.7 1.3-1.3 3.7-1.3-3.7-3.7-1.3 3.7-1.3z" />
    <path d="M15 11.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
  </Icon>
)

/** Headphones: hearing yourself sing. */
export const HeadphonesIcon = () => (
  <Icon>
    <path d="M3.5 12.5V10a6.5 6.5 0 0 1 13 0v2.5" />
    <rect x="2.8" y="11.5" width="3.2" height="5" rx="1.2" />
    <rect x="14" y="11.5" width="3.2" height="5" rx="1.2" />
  </Icon>
)

export const TargetIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="7.5" />
    <circle cx="10" cy="10" r="3.5" />
    <circle cx="10" cy="10" r="0.6" fill="currentColor" />
  </Icon>
)

/** A feather: efficiency mode, which asks less of the computer. */
export const FeatherIcon = () => (
  <Icon>
    <path d="M16.2 3.8c-4.6-.6-8.6 1.8-9.8 6.2l-.9 4.5 4.5-.9c4.4-1.2 6.8-5.2 6.2-9.8z" />
    <path d="M3.6 16.4 11.5 8.5M8.2 11.8h3.6" />
  </Icon>
)

/** A clock wound back: everything sung before. */
export const HistoryIcon = () => (
  <Icon>
    <path d="M3.2 10a6.8 6.8 0 1 0 2.1-4.9L3 7.2" />
    <path d="M3 3.6v3.6h3.6M10 6.4V10l2.6 1.7" />
  </Icon>
)
/** Round again: a part of a song, looped. */
export const PracticeIcon = () => (
  <Icon>
    <path d="M4 9V8a2.5 2.5 0 0 1 2.5-2.5H16" />
    <path d="m13.6 3 2.5 2.5L13.6 8" />
    <path d="M16 11v1a2.5 2.5 0 0 1-2.5 2.5H4" />
    <path d="m6.4 17-2.5-2.5L6.4 12" />
  </Icon>
)
export const PlayIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M4.5 2.4v11.2a.6.6 0 0 0 .92.5l8.6-5.6a.6.6 0 0 0 0-1l-8.6-5.6a.6.6 0 0 0-.92.5z" />
  </svg>
)
export const PauseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
  </svg>
)
/** A reel of tape: the singer's voice, kept. */
export const TapeIcon = () => (
  <Icon>
    <rect x="2.5" y="5" width="15" height="10" rx="2" />
    <circle cx="7" cy="10" r="1.8" />
    <circle cx="13" cy="10" r="1.8" />
    <path d="M7 11.8h6" />
  </Icon>
)
