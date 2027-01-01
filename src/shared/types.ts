/** Types shared by the main process, the window and the phone page. */

import type { ScoreEntry } from './scoreboard'
import type { ScoringChoice } from './scoring'

// ---- what is inside a .uta song file (written by the Python pipeline)

export interface SongManifest {
  format: 'utabako-song'
  version: number
  id: string
  title: string
  artist: string
  duration: number
  source: { kind: 'youtube'; url: string; videoId: string } | { kind: 'file'; name: string }
  createdAt: string
  files: Partial<Record<'instrumental' | 'vocals' | 'video' | 'cover', string>>
  lyricsSource: string
  language: string | null
  /** Absent on songs processed before furigana existed; the app then adds it. */
  hasFurigana?: boolean
  /**
   * The part of the recording that is the song, in seconds, when that is not
   * all of it: a music video's opening scene is left out. Nothing is cut from
   * the file; the player starts and stops here.
   */
  span?: { start: number; end: number }
  /** Set once the song has been changed by hand in the editor: it is then shown exactly as saved. */
  edited?: boolean
  noteCount: number
  lineCount: number
}

/** One bar of the melody. t = start (s), d = duration (s), p = MIDI pitch. */
export interface Note {
  t: number
  d: number
  p: number
}

export interface Melody {
  notes: Note[]
  low: number
  high: number
}

export interface LyricWord {
  t: number
  d: number
  text: string
}

/** Furigana for characters s..e (counted across the line's words joined together). */
export interface RubySpan {
  s: number
  e: number
  r: string
}

export interface LyricLine {
  start: number
  end: number
  words: LyricWord[]
  ruby?: RubySpan[]
}

export interface Lyrics {
  source: string
  language: string | null
  lines: LyricLine[]
}

// ---- app state

/** What looking for a newer version found. `unpackaged`: this copy runs from source and does not update itself. */
export interface UpdateCheck {
  state: 'latest' | 'available' | 'failed' | 'unpackaged'
  /** The version this copy is. */
  current: string
  /** The newer version, when there is one. */
  version?: string
}

/** A newer version of the app on its way in: being fetched, or fetched and waiting for a restart. */
export interface UpdateStatus {
  version: string
  state: 'downloading' | 'ready'
  /** How much has been fetched, 0-1; null when that is not known. */
  share: number | null
}

export interface LibrarySong {
  id: string
  title: string
  artist: string
  duration: number
  hasVideo: boolean
  hasCover: boolean
  /** Cover image address for the app window (this Mac only); phones use /cover/<id>. */
  coverUrl: string | null
  lyricsSource: string
  createdAt: string
  /** The kind of music, as a public catalogue names it ("J-Pop"); null until it is known. */
  genre: string | null
  /** The top score on this song and who holds it, once someone has one. */
  best: ScoreEntry | null
  /** How many scored runs this song has had. */
  plays: number
}

/** A song opened for singing: everything the stage needs. */
export interface LoadedSong {
  manifest: SongManifest
  melody: Melody
  lyrics: Lyrics
  /** URLs on the local server, keyed like `manifest.files`. */
  media: Partial<Record<'instrumental' | 'vocals' | 'video' | 'cover', string>>
}

export interface JobProgress {
  pct: number
  stage: string
  message: string | null
}

export interface QueueItem {
  id: string
  singer: string
  title: string
  artist: string
  thumbnail: string | null
  songId: string
  /** The key this person will sing it in, in semitones from the original. */
  key: number
  /** `processing` until the song file exists, then `ready`. */
  status: 'processing' | 'ready' | 'failed'
  progress: JobProgress | null
  error: string | null
}

/** A song being downloaded and processed. Its id is the id the song will have. */
export interface Job {
  songId: string
  title: string
  thumbnail: string | null
  status: 'waiting' | 'running' | 'failed'
  progress: JobProgress | null
  error: string | null
}

/** One of the Mac's microphones. */
export interface MicDevice {
  id: string
  label: string
}

/** What the singing screen is doing, so a phone can show the right controls. */
export interface StageStatus {
  phase: 'idle' | 'playing' | 'paused' | 'results'
  /** A long intro or interlude that is going on now and can be skipped; absent otherwise. */
  wait?: 'intro' | 'interlude' | null
  /** Volumes, 0 to 1. */
  music: number
  guide: number
  /** Key change in semitones; 0 is the original key. */
  key: number
  /**
   * Where the song had got to when this was reported, and how long it is, in
   * seconds. Reported on every change and every few seconds while playing; a
   * remote counts on from there by itself in between.
   */
  time: number
  duration: number
}

/** One moment of singing heard by a phone acting as the microphone. */
export interface PhoneMicReading {
  /** MIDI pitch, or null when no pitch was heard. */
  midi: number | null
  /** Loudness, 0 to 1. */
  level: number
}

/** Buttons on the phone remote. */
export const REMOTE_COMMANDS = ['toggle', 'restart', 'stop', 'next', 'musicUp', 'musicDown', 'guideUp', 'guideDown', 'keyUp', 'keyDown', 'seekBack', 'seekForward', 'skipWait'] as const

/** The furthest a song can be moved from its original key, in semitones. */
export const MAX_KEY_SHIFT = 6

/** Audio for a song in a chosen key. */
export interface KeyedMedia {
  instrumental: string
  vocals?: string
}
export type RemoteCommand = (typeof REMOTE_COMMANDS)[number]

/** A phone that has the remote open. */
export interface ConnectedPhone {
  /** The id the phone made up for itself. */
  id: string
  /** The singer's name on that phone; empty until they give one. */
  name: string
}

export interface AppState {
  queue: QueueItem[]
  nowPlaying: QueueItem | null
  library: LibrarySong[]
  jobs: Job[]
  stage: StageStatus
  /** The Mac's microphones and the ones in use (none = the system's default). */
  mics: MicDevice[]
  micIds: string[]
  /** How strictly pitch is judged. */
  scoring: ScoringChoice
  /** Whether the app may use Open Karaoke's own servers at all: the internet link for phones, shared charts, public scores. */
  cloud: boolean
  /** Whether new songs look for a chart someone has shared. Off unless switched on: asking names the video. */
  sharedCharts: boolean
  /** Whether a start ticket is asked for when a song with a shared chart begins, so its score can be published afterwards. Off unless switched on: asking names the chart. */
  publicScores: boolean
  /** The phones with the remote open. Shown on this computer only; phones are not told about each other. */
  phones: ConnectedPhone[]
}

/** What the editor is told about sharing a song's chart, before anything is sent. */
export interface ShareInfo {
  /** Why it cannot be shared, or null if it can. */
  bar: 'not from YouTube' | 'not edited' | 'someone else’s' | 'cloud off' | 'signed out' | null
  /** The nickname it would be shared under; empty when signed out. */
  nickname: string
  /** How much would be sent: counts only. `lines` is 0 when only the pitch map is shared. */
  notes: number
  lines: number
  /** The shared chart this song is using now, if any: one it was given, or one shared from it. */
  link: { version: number; author: string | null; mine: boolean; said?: 'good' | 'bad' } | null
}

/** How sharing or rating a chart went: done, or why not. */
export type CloudResult = { ok: true; version?: number } | { ok: false; why: 'cloud off' | 'signed out' | 'too many' | 'not accepted' | 'taken down' | 'unreachable' | 'not allowed' }

/** A run just sung that can be published, as the results screen is told of it. */
export interface TurnInfo {
  id: string
  /** True when a phone queued this song: only its singer can publish it, from their own phone and under their own account. */
  byPhone: boolean
}

/** How publishing a score went. `standing` is the better score already on the board, when this one did not beat it. */
export type PublishResult = { ok: true; score: number; best: boolean; standing?: number } | { ok: false; why: 'cloud off' | 'signed out' | 'too many' | 'ticket' | 'not sung' | 'not accepted' | 'unreachable' | 'not allowed' }

/** A song's public board, as the window is given it. */
export type BoardAnswer = { state: 'none' } | { state: 'failed' } | { state: 'ok'; title: string; board: import('./publicScore').Board }

/** What the window is told about the app's own account. Never the session itself. */
export interface AccountState {
  /** Who is signed in, or null. */
  account: { provider: import('./account').Provider; nickname: string } | null
  /** The sign-ins the relay offers now. Empty if it offers none, or cannot be reached. */
  providers: import('./account').Provider[]
  /** True while the system browser is open on a sign-in the app is waiting for. */
  signingIn: boolean
  /** False where the computer has no secure store: the sign-in then lasts only until the app closes. */
  remembered: boolean
}

export interface RemoteInfo {
  url: string
  qrDataUrl: string
  /** Which way phones connect: over the home network, or through the relay from anywhere. */
  via: RemoteVia
  /** Whether the line to the relay is up. Only matters when `via` is `internet`. */
  internet: 'off' | 'connecting' | 'on'
}

export type RemoteVia = 'local' | 'internet'

/** What helps when a phone cannot reach the remote. */
export interface RemoteHelp {
  /** The remote's address, to type by hand. */
  url: string
  /** The same page at this computer's other addresses, in case the first is the wrong network. */
  others: string[]
  /** Windows only: whether its firewall lets phones in. `none` elsewhere. */
  firewall: 'open' | 'closed' | 'none'
}

export interface VideoInfo {
  videoId: string
  title: string
  artist: string
  videoTitle: string
  duration: number | null
  thumbnail: string | null
}

export interface SearchResult {
  videoId: string
  url: string
  title: string
  channel: string
  duration: number | null
  thumbnail: string | null
}

export interface AddUrlRequest {
  url: string
  singer: string
  /** Shown while the song is being prepared. */
  title?: string
  artist?: string
  /**
   * True when the user typed the title or artist themselves, which makes them
   * binding. Otherwise they are a guess the processor is free to improve on.
   */
  namesEdited?: boolean
  thumbnail?: string | null
  /** Key to sing it in; left out, the singer's key from last time is used. */
  key?: number
  /** Add to the library only, without queueing it to be sung. */
  libraryOnly?: boolean
}

/** What happened when the user chose "Import". */
export type ImportResult = { status: 'cancelled' } | { status: 'started' | 'exists'; title: string }

/** Lines printed by the Python pipeline. */
export type PipelineEvent =
  | { type: 'progress'; stage: string; stagePct: number; pct: number; message: string | null }
  | { type: 'done'; path: string; manifest: SongManifest }
  | { type: 'error'; message: string }
  | ({ type: 'info' } & VideoInfo)
  | { type: 'results'; results: SearchResult[] }
  | { type: 'shifted'; files: string[] }

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return ''
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
