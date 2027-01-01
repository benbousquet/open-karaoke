import type { SongEdit } from '@shared/edit'
import type { CoverMusic, CoverSaved, Performance, PerformanceDraft } from '@shared/performance'
import type { Recommendation } from '@shared/recommend'
import type { SongScores, Standing } from '@shared/scoreboard'
import type { ScoringChoice, ScoringMode } from '@shared/scoring'
import type { AccountState, AddUrlRequest, AppState, BoardAnswer, CloudResult, PublishResult, ShareInfo, TurnInfo, ImportResult, KeyedMedia, LoadedSong, MicDevice, PhoneMicReading, RemoteCommand, RemoteHelp, RemoteInfo, RemoteVia, SearchResult, StageStatus, VideoInfo, UpdateCheck, UpdateStatus } from '@shared/types'

/** Everything the window may ask the main process to do. */
export interface UtabakoApi {
  /** The system the app runs on, as Node names it: 'darwin', 'win32' or 'linux'. */
  platform: string
  getState(): Promise<AppState>
  /** Calls back whenever the queue, library or jobs change. Returns an unsubscribe. */
  onState(listener: (state: AppState) => void): () => void
  getRemote(): Promise<RemoteInfo>
  /** The app's own account as last known. The relay is asked in the background; what it says arrives through `onAccount`. */
  getAccount(): Promise<AccountState>
  /** Calls back whenever the account changes. Returns an unsubscribe. */
  onAccount(listener: (account: AccountState) => void): () => void
  /**
   * Sign in through the system browser. `landing` is what the browser's page says at the end.
   * Resolves to whether the app ended up signed in.
   */
  signIn(provider: string, landing: string): Promise<boolean>
  /** Give up on a sign-in that is waiting for the browser. */
  cancelSignIn(): Promise<void>
  signOut(): Promise<void>
  /** Change the account's nickname. Resolves to whether it was taken. */
  renameAccount(nickname: string): Promise<boolean>
  /** Delete the account and everything under it. Resolves to whether it is gone. */
  deleteAccount(): Promise<boolean>
  /** Open the relay's privacy policy or terms in the system browser. */
  openPolicy(page: 'privacy' | 'terms'): Promise<void>
  /** Whether a song's chart can be shared, and what sharing it would send. Sends nothing. */
  shareInfo(songId: string): Promise<ShareInfo>
  /** Share a song's chart: its timings and pitch map, never its words or sound. */
  shareChart(songId: string): Promise<CloudResult>
  /** Say whether the shared chart a song was given is good. */
  rateChart(songId: string, good: boolean): Promise<CloudResult>
  /** Switch public scores on or off: whether a start ticket is asked for as a song with a shared chart begins. */
  usePublicScores(on: boolean): Promise<void>
  /** A song starts (or starts again) on stage. */
  startTurn(songId: string): Promise<void>
  /** A song was sung through. Resolves to the turn if it can be published, else null. Sends nothing. */
  finishTurn(run: { songId: string; singer: string; key: number; mode: string; trace: unknown; score: number }): Promise<TurnInfo | null>
  /** Publish a turn under `singer`: its pitch trace, that name, the key and mode. Never audio. */
  publishTurn(turnId: string, singer: string): Promise<PublishResult>
  /** A song's public board. Needs no account. */
  publicBoard(songId: string): Promise<BoardAnswer>
  /** One public score's replay: the singer's pitch line and the notes it was sung against. */
  publicReplay(scoreId: string): Promise<import('@shared/publicScore').Replay | null>
  /** Switch looking for shared charts on or off. */
  useSharedCharts(on: boolean): Promise<void>
  /** Remove a phone from the remote until the app is restarted. */
  bootPhone(id: string): Promise<void>
  /** Choose whether phones connect over the home network or through the internet relay. */
  setRemoteVia(via: RemoteVia): Promise<RemoteInfo>
  /** Called when the remote's address or the relay's state changes. */
  onRemote(listener: (remote: RemoteInfo) => void): () => void
  /** Switch everything that uses Open Karaoke's servers on or off. */
  setCloud(on: boolean): Promise<void>
  /** What to show when a phone cannot connect. */
  remoteHelp(): Promise<RemoteHelp>
  /** Ask Windows to let phones through its firewall. Resolves with the state afterwards. */
  openFirewall(): Promise<RemoteHelp['firewall']>
  videoInfo(url: string): Promise<VideoInfo>
  addVideo(request: AddUrlRequest): Promise<void>
  /** Ask for an audio or video file and start turning it into a song. */
  importFile(): Promise<ImportResult>
  queueSong(songId: string, singer: string, key?: number): Promise<void>
  /** Change the key of a queued entry, or of the song being sung. */
  setQueueKey(id: string, key: number): Promise<boolean>
  removeFromQueue(id: string): Promise<void>
  moveInQueue(id: string, delta: number): Promise<void>
  /** Take the next ready song off the queue and open it. */
  startNext(): Promise<LoadedSong | null>
  singNow(songId: string, singer: string): Promise<LoadedSong>
  finishSong(): Promise<void>
  /**
   * The song's audio moved up or down by `semitones`, and (for practice) slowed to `tempo`
   * percent of its speed without changing its pitch. Takes a couple of seconds the first time.
   */
  songInKey(songId: string, semitones: number, tempo?: number): Promise<KeyedMedia>
  /** Open a song for practice. The queue is not touched. */
  openPractice(songId: string): Promise<LoadedSong>
  /** Put a finished run on the song's board. Resolves with what it achieved. */
  recordScore(songId: string, singer: string, score: number, key: number, mode: ScoringMode): Promise<Standing>
  /** A song's board and latest runs, or null if nobody has a score on it. */
  songScores(songId: string): Promise<SongScores | null>
  /** Every past performance, newest first. */
  performances(): Promise<Performance[]>
  /** Keep a finished performance, with the singer's voice as a WAV file when it was recorded. Both stay on this computer. */
  savePerformance(draft: PerformanceDraft, wav?: ArrayBuffer | null): Promise<Performance>
  /** The recording of a performance, as the bytes of its sound file; null if it has none. */
  coverAudio(id: string): Promise<Uint8Array | null>
  /** The music a cover was sung to, in the key it was sung in; null once the song has left the library. */
  coverMusic(id: string): Promise<CoverMusic | null>
  /** Delete a performance's recording for good. Resolves with the history afterwards. */
  deleteCover(id: string): Promise<Performance[]>
  /** Take a performance, and its recording, out of the history. */
  removePerformance(id: string): Promise<Performance[]>
  /** Show a recording in its folder, or the folder itself when no performance is named. */
  revealCover(id?: string): Promise<void>
  /** Ask where to save a finished cover (handed over as a WAV file) and write it there, as M4A or WAV. */
  exportCover(wav: ArrayBuffer, name: string, title: string): Promise<CoverSaved>
  /** Choose easy or hard scoring for everyone, or none. */
  setScoring(mode: ScoringChoice): Promise<boolean>
  /** Look for new songs on YouTube. Takes a few seconds. */
  search(query: string): Promise<SearchResult[]>
  /** New songs by artists sung lately or already in the library. */
  recommendations(): Promise<Recommendation[]>
  /** Look for a newer version now. Says which version this is, and what was found. */
  checkForUpdates(): Promise<UpdateCheck>
  /** Which version of the app this is. */
  getVersion(): Promise<string>
  /** A newer version being downloaded or ready to install, or null. */
  getUpdate(): Promise<UpdateStatus | null>
  /** Calls back as a download starts, progresses and finishes. Returns an unsubscribe. */
  onUpdate(listener: (status: UpdateStatus | null) => void): () => void
  allowMicrophone(): Promise<boolean>
  /** Tell tablets which microphones this computer has and which is in use. */
  reportMics(mics: MicDevice[], micIds: string[]): void
  /** Calls back when a tablet chooses another microphone for this computer. Returns an unsubscribe. */
  onMicSelect(listener: (deviceIds: string[]) => void): () => void
  /** Tell phones what the singing screen is doing. */
  reportStage(status: StageStatus): void
  /** Calls back with pitch readings while a phone is being used as the microphone. Returns an unsubscribe. */
  onPhoneMic(listener: (client: string, readings: PhoneMicReading[]) => void): () => void
  /**
   * Experimental direct link (see src/shared/directLink.ts). Calls back when a
   * phone offers one: answer with `answerDirect`, passing null if none can be made.
   */
  onDirectOffer(listener: (id: string, client: string, sdp: string) => void): () => void
  answerDirect(id: string, sdp: string | null): void
  /** Pass on microphone readings that arrived over a phone's direct link. */
  directMic(client: string, readings: PhoneMicReading[]): void
  /** Calls back when someone presses a button on a phone remote. Returns an unsubscribe. */
  onRemoteCommand(listener: (command: RemoteCommand) => void): () => void
  /** Open a song for editing by hand: all its notes, and its lines as they are sung. */
  openEditor(songId: string): Promise<LoadedSong>
  /** Save an edit into the song's file. The original is kept beside it the first time. */
  saveEdit(songId: string, changes: SongEdit): Promise<void>
  revealSong(songId: string): Promise<void>
  deleteSong(songId: string): Promise<void>
  dismissJob(songId: string): Promise<void>
}

declare global {
  interface Window {
    utabako: UtabakoApi
  }
}
