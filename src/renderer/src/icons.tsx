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

export const TargetIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="7.5" />
    <circle cx="10" cy="10" r="3.5" />
    <circle cx="10" cy="10" r="0.6" fill="currentColor" />
  </Icon>
)
