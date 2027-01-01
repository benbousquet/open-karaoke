import type { SongEdit } from '@shared/edit'
import type { CoverMusic, CoverSaved, CoverSound, Performance, PerformanceDraft } from '@shared/performance'
import type { PolishSettings } from '@shared/polish'
import type { Recommendation } from '@shared/recommend'
import type { SongScores, Standing } from '@shared/scoreboard'
import type { ScoringChoice, ScoringMode } from '@shared/scoring'
import type { WatchInfo, WatchReply } from '@shared/watchParty'
import type { AddUrlRequest, AppState, ImportResult, KeyedMedia, LoadedSong, MicDevice, PhoneMicReading, RemoteCommand, RemoteHelp, RemoteInfo, RemoteVia, SearchResult, StageStatus, VideoInfo, UpdateCheck, UpdateStatus } from '@shared/types'

/** Everything the window may ask the main process to do. */
export interface UtabakoApi {
  /** The system the app runs on, as Node names it: 'darwin', 'win32' or 'linux'. */
  platform: string
  getState(): Promise<AppState>
  /** Calls back whenever the queue, library or jobs change. Returns an unsubscribe. */
  onState(listener: (state: AppState) => void): () => void
  getRemote(): Promise<RemoteInfo>
  /** Switch looking for shared charts on or off. */
  useSharedCharts(on: boolean): Promise<void>
  /**
   * Remove a phone from the remote. Blocked (the default), it stays out until the app is restarted;
   * with `block` false and the waiting room on, it is put back outside and may ask again.
   */
  bootPhone(id: string, block?: boolean): Promise<void>
  /** The waiting room's switches: whether phones have to ask to join, and whether guests already in may answer. */
  setDoor(ask: boolean, guests: boolean): Promise<void>
  /** Let in, or turn away, someone at the door. Resolves false if that request was already answered or lapsed. */
  answerDoor(key: string, letIn: boolean): Promise<boolean>
  /** Let in everyone at the door. */
  letEveryoneIn(): Promise<void>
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
  /**
   * A performance's cover, as the bytes of its sound file; null if it has none. Without `which`, the
   * polished copy when there is one, otherwise the recording; `'original'` is always the recording as made.
   */
  coverAudio(id: string, which?: CoverSound): Promise<Uint8Array | null>
  /** Keep a polished copy of a cover (a WAV file as long as the recording) beside it. The recording is not changed. Resolves with the history afterwards. */
  polishCover(id: string, wav: ArrayBuffer, settings: PolishSettings): Promise<Performance[]>
  /** Delete a cover's polished copy, going back to the recording as it was made. */
  unpolishCover(id: string): Promise<Performance[]>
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
  /** Switch efficiency mode on or off; `keepVideo` (left out: unchanged) says whether it still shows a song's video. */
  setEfficiency(on: boolean, keepVideo?: boolean): Promise<boolean>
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
  /**
   * The watch party (see src/shared/watchParty.ts): whether one is on, and its link.
   * `startWatchParty` makes a new link; `stopWatchParty` ends the party, and the link with it.
   */
  getWatchParty(): Promise<WatchInfo>
  startWatchParty(): Promise<WatchInfo>
  stopWatchParty(): Promise<WatchInfo>
  /** Called when the party starts or ends, or the line to the relay changes. Returns an unsubscribe. */
  onWatchParty(listener: (info: WatchInfo) => void): () => void
  /** Calls back when a browser offers to watch: answer with `answerWatch`. Returns an unsubscribe. */
  onWatchOffer(listener: (id: string, client: string, name: string, sdp: string) => void): () => void
  answerWatch(id: string, reply: WatchReply): void
  /** Calls back when a viewer's page says it is leaving. Returns an unsubscribe. */
  onWatchBye(listener: (client: string, removed?: 'blocked' | 'away') => void): () => void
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
