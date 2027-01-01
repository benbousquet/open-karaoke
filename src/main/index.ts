import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { MAX_DESCRIPTION } from '@shared/directLink'
import { cleanIceServers, DEFAULT_ICE_SERVERS, MAX_WATCH_DESCRIPTION, REFUSAL_STATUS, REFUSALS, watchLink, type IceServer, type Refusal, type WatchInfo, type WatchReply, type WatchRequest } from '@shared/watchParty'
import { mayProcess } from '@shared/efficiency'
import { existsSync, mkdirSync, promises as fs, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, session, shell, systemPreferences } from 'electron'
import QRCode from 'qrcode'
import { MAX_KEY_SHIFT, type AddUrlRequest, type AppState, type ImportResult, type KeyedMedia, type LoadedSong, type MicDevice, type QueueItem, type RemoteHelp, type RemoteInfo, type RemoteVia, type SearchResult, type StageStatus, type UpdateStatus } from '@shared/types'
import type { SongEdit } from '@shared/edit'
import { breakLongLines } from '@shared/lineBreaks'
import { dropStrayNotes } from '@shared/strayNotes'
import { keyMemoryName } from '@shared/keyMemory'
import { pickArtists, pickNewSongs, type Recommendation, type SungSong } from '@shared/recommend'
import type { CoverMusic, CoverSaved, CoverSound, Performance } from '@shared/performance'
import { recordScore, type SongScores, type Standing } from '@shared/scoreboard'
import { DEFAULT_SCORING, SCORING_CHOICES, type ScoringChoice, type ScoringMode } from '@shared/scoring'
import { readWavHeader } from '@shared/wav'
import { parseYouTubeUrl, watchUrl } from '@shared/youtube'
import { FFMPEG, isKeyedName, KeyShifter, keyedName } from './keyshift'
import { isTempoPercent } from '@shared/tempo'
import { Genres } from './genres'
import { HoldLease } from './hold'
import { Library } from './library'
import { PerformanceStore } from './performances'
import { JobRunner, ownTools, Pipeline } from './pipeline'
import { SingQueue, type QueueEntry } from './queue'
import { features } from '@shared/features'
import { withChart } from './charts'
import { cloudAllowed, readCloudSetting, setCloudAllowed } from './cloud'
import { firewallState, openFirewall } from './firewall'
import { lanAddress, learnRoute, otherAddresses } from './network'
import { Relay } from './relay'
import { LocalServer } from './server'
import { checkNow, startUpdates } from './updater'

const YOUTUBE_PARTITION = 'persist:youtube'

let window: BrowserWindow | null = null
/** A newer version being downloaded, or ready and waiting for a restart: shown in the window's side rail. */
let updateStatus: UpdateStatus | null = null

// The app was first called Utabako, then Song Star, then Songverse. Its settings
// folder keeps the first name, so nothing saved there (keys, scores, microphone
// timing) was lost by any rename.
const settingsDir = app.getPath('userData')
app.setName('Open Karaoke')
app.setPath('userData', settingsDir)

/**
 * A file or folder that ships with the app but is not part of its code: the
 * song processor and the phone remote's page. Run from source these are in
 * the project folder. Installed, they sit beside the app's archive as real
 * files (electron-builder.yml puts them there), because `uv` and Python
 * cannot read inside the archive.
 */
function bundled(...parts: string[]): string {
  return path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...parts)
}

/** The system's Music folder. Some Linux desktops do not name one. */
function musicDir(): string {
  try {
    return app.getPath('music')
  } catch {
    return path.join(app.getPath('home'), 'Music')
  }
}

// Songs live in ~/Music/Utabako (the app's first name; kept so existing songs stay put)
// unless UTABAKO_LIBRARY points somewhere else.
const libraryDir = process.env.UTABAKO_LIBRARY || path.join(musicDir(), 'Utabako')
const library = new Library(libraryDir, path.join(app.getPath('userData'), 'cache'))
// An installed app cannot write inside itself, so its Python libraries go in the settings folder.
// It also brings its own `uv` (in `bin`) and lends the downloader Electron's JavaScript engine.
const pipeline = new Pipeline(bundled('pipeline'), app.isPackaged ? path.join(app.getPath('userData'), 'pipeline-env') : undefined, ownTools(app.isPackaged ? bundled('bin') : undefined))
// Songs in other keys. Until ffmpeg has been set up, the song processor does the work instead (slower).
const keyShifter = new KeyShifter((dir, shift) => pipeline.run(['shift', '--dir', dir, '--semitones', String(shift)], () => undefined).done, MAX_KEY_SHIFT)
const owners = new Map<string, string>() // queue entry id -> phone that added it

/**
 * Each singer's key for each song, kept between runs so that adding a song
 * again starts from the key that person used last time.
 */
const keysFile = path.join(app.getPath('userData'), 'keys.json')
let keys: Record<string, number> = {}
try {
  keys = JSON.parse(readFileSync(keysFile, 'utf8')) as Record<string, number>
} catch {
  // first run, or an unreadable file: start with no remembered keys
}
const rememberedKey = (singer: string, songId: string): number => keys[keyMemoryName(singer, songId)] ?? 0
function rememberKey(singer: string, songId: string, key: number): void {
  if (key === 0) delete keys[keyMemoryName(singer, songId)]
  else keys[keyMemoryName(singer, songId)] = key
  void fs.writeFile(keysFile, JSON.stringify(keys)).catch(() => undefined)
}
/** Change an entry's key and remember it for that singer and song. */
function setEntryKey(id: string, key: number): boolean {
  const entry = queue.setKey(id, Math.round(key))
  if (entry) rememberKey(entry.singer, entry.songId, entry.key)
  return Boolean(entry)
}
/** Scores for every song, kept between runs: each singer's best and the latest runs. */
const scoresFile = path.join(app.getPath('userData'), 'scores.json')
let scores: Record<string, SongScores> = {}
try {
  scores = JSON.parse(readFileSync(scoresFile, 'utf8')) as Record<string, SongScores>
} catch {
  // first run, or an unreadable file: start with an empty board
}
/** Choices that apply to the whole room, kept between runs. */
const settingsFile = path.join(app.getPath('userData'), 'settings.json')
const settings: { scoring: ScoringChoice; remoteVia: RemoteVia; cloud: boolean; sharedCharts: boolean; efficiency: boolean; keepVideo: boolean } = { scoring: DEFAULT_SCORING, remoteVia: 'local', cloud: true, sharedCharts: false, efficiency: false, keepVideo: false }
try {
  const saved = JSON.parse(readFileSync(settingsFile, 'utf8')) as { scoring?: unknown; remoteVia?: unknown; cloud?: unknown; sharedCharts?: unknown; efficiency?: unknown; keepVideo?: unknown }
  settings.scoring = SCORING_CHOICES.find((choice) => choice === saved.scoring) ?? DEFAULT_SCORING
  settings.remoteVia = saved.remoteVia === 'internet' ? 'internet' : 'local'
  settings.cloud = readCloudSetting(saved.cloud)
  setCloudAllowed(settings.cloud)
  settings.sharedCharts = saved.sharedCharts === true
  // Efficiency mode is only ever on because someone chose it.
  settings.efficiency = saved.efficiency === true
  settings.keepVideo = saved.keepVideo === true
} catch {
  // first run: the relaxed game
}
function setScoring(mode: unknown): boolean {
  const known = SCORING_CHOICES.find((candidate) => candidate === mode)
  if (!known) return false
  settings.scoring = known
  void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
  publish()
  return true
}

/** Switch efficiency mode on or off, or choose whether it keeps the video behind the lyrics. */
function setEfficiency(on: unknown, keepVideo?: unknown): boolean {
  if (typeof on !== 'boolean') return false
  settings.efficiency = on
  if (typeof keepVideo === 'boolean') settings.keepVideo = keepVideo
  void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
  if (!holdProcessing()) publish()
  return true
}

/** What has been sung lately, newest first. Recommendations start from here. */
const historyFile = path.join(app.getPath('userData'), 'history.json')
let history: SungSong[] = []
try {
  history = JSON.parse(readFileSync(historyFile, 'utf8')) as SungSong[]
} catch {
  // nothing sung yet
}
function noteSung(songId: string, artist: string): void {
  history = [{ songId, artist, at: new Date().toISOString() }, ...history].slice(0, 60)
  void fs.writeFile(historyFile, JSON.stringify(history)).catch(() => undefined)
}

/** Run the app's ffmpeg on some files. Rejects if it is not there yet (it arrives with the first song made) or fails. */
function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!existsSync(FFMPEG)) return reject(new Error('The sound converter is not set up yet.'))
    execFile(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 120_000 }, (error) => (error ? reject(error) : resolve()))
  })
}

/**
 * Every past performance and the recordings of the singers' voices, kept in
 * the app's data folder on this computer and nowhere else. A recording is
 * rewritten as FLAC (smaller, and nothing is lost) when ffmpeg is there.
 */
const performances = new PerformanceStore(app.getPath('userData'), (wav, target) => ffmpeg(['-i', wav, '-c:a', 'flac', target]))

/** Each song's genre, for the galaxy: looked up in the background and kept between runs. */
const genres = new Genres(path.join(app.getPath('userData'), 'genres.json'))
const findGenres = (): void => void genres.fill(library.list(), () => publish())

/** Searches are slow (each one asks YouTube), so answers are kept for a while. */
const searches = new Map<string, { at: number; results: Promise<SearchResult[]> }>()
function search(query: string, keepMinutes = 5): Promise<SearchResult[]> {
  const key = query.toLowerCase()
  const hit = searches.get(key)
  if (hit && Date.now() - hit.at < keepMinutes * 60_000) return hit.results
  const results = pipeline.search(query)
  searches.set(key, { at: Date.now(), results })
  results.catch(() => searches.delete(key))
  if (searches.size > 80) searches.delete(searches.keys().next().value as string)
  return results
}

/** New songs by artists sung lately, then by artists already in the library. */
async function recommendations(): Promise<Recommendation[]> {
  const songs = library.list()
  const owned = [...songs.map((song) => ({ id: song.id, title: song.title })), ...jobs.list().map((job) => ({ id: job.songId, title: job.title }))]
  const rows = await Promise.all(
    pickArtists(history, songs).map(async (pick) => {
      const results = await search(pick.artist, 6 * 60).catch(() => [])
      return { ...pick, results: pickNewSongs(results, owned, pick.artist) }
    }),
  )
  return rows.filter((row) => row.results.length > 0)
}

let stageStatus: StageStatus = { phase: 'idle', music: 1, guide: 0, key: 0, time: 0, duration: 0 }
// The window reports which microphones the Mac has; tablets read this to offer the choice.
let micState: { mics: MicDevice[]; micIds: string[] } = { mics: [], micIds: [] }
const queue = new SingQueue(() => publish())
const jobs = new JobRunner(
  pipeline,
  library.dir,
  () => publish(),
  async (manifest, file) => {
    await library.register(file)
    findGenres()
    // A chart someone has already tuned for this video replaces what was just worked out.
    if (features.sharedCharts && settings.sharedCharts && cloudAllowed()) void useSharedChart(manifest.id).catch((error: unknown) => console.error('Could not use a shared chart:', error))
  },
  // In efficiency mode the processor also runs at low priority, so that whatever else the computer is doing comes first.
  () => ({ UTABAKO_HOLD_FILE: processingHold.file, ...(settings.efficiency ? { UTABAKO_GENTLE: '1' } : {}) }),
)
/** Pauses the song being made while a song is sung in efficiency mode. */
const processingHold = new HoldLease(path.join(app.getPath('userData'), 'processing-hold'))

/**
 * Hold the song processor back, or let it go, to match what is happening now
 * (see `mayProcess`). Returns true if that changed anything, in which case the
 * window and the phones have been told.
 */
function holdProcessing(): boolean {
  const held = !mayProcess(settings.efficiency, stageStatus.phase)
  if (held === jobs.held) return false
  processingHold.set(held)
  jobs.setHeld(held) // tells everyone: the songs being prepared now say they are waiting
  return true
}

/** Offers of a direct link that the window has yet to answer. */
const directOffers = new Map<string, (answer: string | null) => void>()

// ---------------------------------------------------------------- the watch party

/**
 * The watch party in progress (see src/shared/watchParty.ts): its key, or
 * null when none is on. The key is made when the host starts a party and
 * thrown away when they end it; nothing is saved, so the app always starts
 * with no party on.
 */
let watchKey: string | null = null
/** Viewers' offers that the window has yet to answer. */
const watchOffers = new Map<string, (reply: WatchReply) => void>()

/**
 * The servers a viewer and this computer use to find each other.
 *
 * Only a STUN server by default, which tells each end its own address and
 * carries nothing. A TURN server, which carries the stream for the networks
 * that cannot be reached directly, would be added here: either a fixed list
 * (as `UTABAKO_ICE_SERVERS` does for trying one out), or credentials fetched
 * for each party from whoever runs it. Both ends are given this same list.
 */
function watchServers(): IceServer[] {
  try {
    const own = cleanIceServers(JSON.parse(process.env.UTABAKO_ICE_SERVERS ?? 'null'))
    if (process.env.UTABAKO_ICE_SERVERS != null) return own
  } catch {
    // not a list: use the usual one
  }
  return DEFAULT_ICE_SERVERS
}

const watchInfo = (): WatchInfo => ({ on: watchKey != null, url: watchKey ? watchLink(relay.url, watchKey) : null, relay: relay.state, servers: watchServers() })

/** Whether two keys are the same, taking as long to say no as to say yes. */
const sameKey = (a: string, b: string): boolean => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

const refuseWatch = (why: Refusal): { status: number; body: Record<string, unknown> } => ({ status: REFUSAL_STATUS[why], body: { refused: why } })

/** Answer a browser that asks to watch. Without the key of the party that is on right now, there is nothing to find out. */
async function answerWatch(client: string, request: WatchRequest): Promise<{ status: number; body: Record<string, unknown> }> {
  const target = window
  if (!watchKey || !cloudAllowed() || !target || !sameKey(request.key, watchKey)) return refuseWatch('over')
  if (request.t === 'hello') return { status: 200, body: { servers: watchServers() } }
  if (request.t === 'bye') {
    target.webContents.send('watch-bye', client)
    return { status: 200, body: { ok: true } }
  }
  // Only the window can hold the link (it is the part of the app with WebRTC, and the picture is its own).
  const reply = await new Promise<WatchReply>((resolve) => {
    const id = randomUUID()
    watchOffers.set(id, resolve)
    setTimeout(() => watchOffers.delete(id) && resolve({ refused: 'busy' }), 12_000)
    target.webContents.send('watch-offer', id, client, request.name, request.sdp)
  })
  return 'sdp' in reply ? { status: 200, body: { sdp: reply.sdp } } : refuseWatch(reply.refused)
}

/** End the party: the key is forgotten, so the link opens nothing, and the line to the relay closes unless phones use it. */
function endWatchParty(): void {
  watchKey = null
  for (const reply of watchOffers.values()) reply({ refused: 'over' })
  watchOffers.clear()
  // A watch link also holds the remote's code, and the relay takes a new code whenever its line closes. So the
  // line is closed here even where phones use the internet link: the party's link then opens neither the picture
  // nor the remote. (Those phones scan the new code to come back.)
  relay.stop()
  syncRelay()
  window?.webContents.send('watch', watchInfo())
}

/** The line to the relay is open while phones connect through the internet, or a watch party is on; never with the cloud switched off. */
function syncRelay(): void {
  if (cloudAllowed() && (settings.remoteVia === 'internet' || watchKey != null)) relay.start()
  else relay.stop()
}

const server = new LocalServer({
  remotePage: bundled('resources', 'remote', 'index.html'),
  state: () => snapshot(),
  // Only this computer's window shows who is connected, so phones are not sent anything.
  phonesChanged: () => window?.webContents.send('state', snapshot()),
  search,
  recommendations,
  setScoring,
  queueSong: (songId, singer, owner, key) => {
    const id = queueSong(songId, singer, key)
    owners.set(id, owner)
    return id
  },
  rememberedKey,
  setOwnKey: (id, key, owner) => Boolean(owner) && owners.get(id) === owner && (setEntryKey(id, key) || queue.find(id)?.key === Math.round(key)),
  queueVideo: ({ videoId, url, title, thumbnail, singer, owner, key }) => {
    ensureProcessing(videoId, url, title, thumbnail)
    const id = queue.add({ singer, songId: videoId, title, artist: '', thumbnail, key: key ?? rememberedKey(singer, videoId) }).id
    if (key != null) rememberKey(singer, videoId, key)
    owners.set(id, owner)
    return id
  },
  moveInQueue: (id, index) => queue.moveTo(id, index),
  removeOwn: (id, owner) => {
    if (!owner || owners.get(id) !== owner) return false
    queue.remove(id)
    return true
  },
  control: (command) => window?.webContents.send('remote-command', command),
  selectMics: (deviceIds) => window?.webContents.send('mic-select', deviceIds),
  phoneMic: (client, readings) => window?.webContents.send('phone-mic', client, readings),
  // Only the window can hold a direct link (it is the part of the app with WebRTC), so the offer is passed to it.
  directOffer: (client, sdp) =>
    new Promise((resolve) => {
      if (!window) return resolve(null)
      const id = randomUUID()
      directOffers.set(id, resolve)
      setTimeout(() => directOffers.delete(id) && resolve(null), 8000)
      window.webContents.send('direct-offer', id, client, sdp)
    }),
  watch: answerWatch,
  mediaFile: (songId, name) => {
    const manifest = library.get(songId)
    // A song's own files, or a copy of its audio rendered in another key or slowed for practice.
    const known = manifest && (Object.values(manifest.files).includes(name) || isKeyedName(name))
    if (!known) return null
    const file = path.join(library.unpackedDir(songId), name)
    return existsSync(file) ? file : null
  },
  coverFile: (songId) => {
    const file = /^[\w-]+$/.test(songId) ? library.coverPath(songId) : ''
    return file && existsSync(file) ? file : null
  },
})

/**
 * The waiting room's two switches, kept between runs: whether phones have to ask to join,
 * and whether guests already in may answer. Who has been let in is not kept: each run of
 * the app is a new party.
 */
const doorFile = path.join(app.getPath('userData'), 'door.json')
try {
  const saved = JSON.parse(readFileSync(doorFile, 'utf8')) as { ask?: unknown; guests?: unknown }
  server.setDoor(saved.ask === true, saved.guests === true)
} catch {
  // never set: phones join without asking
}

// The line to the internet relay, for phones that are not on this network. Off unless chosen.
const relay = new Relay(
  () => ({ origin: `http://127.0.0.1:${server.port}`, token: server.remoteToken, key: server.relayKey }),
  () => {
    void remoteInfo().then((remote) => window?.webContents.send('remote', remote))
    window?.webContents.send('watch', watchInfo())
  },
)

/** Where phones should go, as an address and a QR code. */
async function remoteInfo(): Promise<RemoteInfo> {
  await learnRoute()
  // With the cloud switched off, phones connect over the home network whatever was chosen before.
  const via = cloudAllowed() ? settings.remoteVia : 'local'
  const url = via === 'internet' ? relay.url : server.remoteUrl
  const qrDataUrl = await QRCode.toDataURL(url, { margin: 1, width: 480, color: { dark: '#161618ff', light: '#ffffffff' } })
  return { url, qrDataUrl, via, internet: relay.state }
}


// ---------------------------------------------------------------- state

/** Turn a queue entry into what the screens show, with its current status. */
function describe(entry: QueueEntry): QueueItem {
  const manifest = library.get(entry.songId)
  const job = jobs.get(entry.songId)
  return {
    ...entry,
    title: manifest?.title ?? entry.title,
    artist: manifest?.artist ?? entry.artist,
    thumbnail: manifest?.files.cover ? server.coverUrl(entry.songId) : entry.thumbnail,
    status: manifest ? 'ready' : job?.status === 'failed' || !job ? 'failed' : 'processing',
    progress: manifest ? null : (job?.progress ?? null),
    ...(!manifest && job && job.status !== 'failed' && jobs.held ? { held: true } : {}),
    error: manifest ? null : (job?.error ?? (job ? null : 'This song is no longer available.')),
  }
}

function snapshot(): AppState {
  return {
    queue: queue.list().map(describe),
    nowPlaying: queue.nowPlaying ? describe(queue.nowPlaying) : null,
    library: library.list().map((song) => ({
      ...song,
      coverUrl: song.hasCover ? server.coverUrl(song.id) : null,
      genre: genres.of(song.id),
      best: scores[song.id]?.best[0] ?? null,
      plays: scores[song.id]?.plays ?? 0,
    })),
    jobs: jobs.list(),
    stage: stageStatus,
    door: server.door,
    ...micState,
    scoring: settings.scoring,
    cloud: settings.cloud,
    sharedCharts: features.sharedCharts && settings.sharedCharts,
    efficiency: { on: settings.efficiency, keepVideo: settings.keepVideo },
    phones: server.connected,
  }
}

/** Tell the window and every phone that something changed. */
function publish(): void {
  window?.webContents.send('state', snapshot())
  server.broadcast()
}

// ---------------------------------------------------------------- actions

function ensureProcessing(songId: string, url: string, title: string, thumbnail: string | null, names?: { title?: string; artist?: string }): void {
  if (library.has(songId)) return
  const args = ['--url', url]
  if (names?.title) args.push('--title', names.title)
  if (names?.artist) args.push('--artist', names.artist)
  jobs.start({ songId, title, thumbnail, args })
}

function queueSong(songId: string, singer: string, key?: number): string {
  const manifest = library.get(songId)
  if (!manifest) throw new Error('That song is not in the library.')
  if (key != null) rememberKey(singer, songId, key)
  return queue.add({ singer, songId, title: manifest.title, artist: manifest.artist, thumbnail: null, key: key ?? rememberedKey(singer, songId) }).id
}

async function load(songId: string): Promise<LoadedSong> {
  const opened = await library.open(songId)
  const media: LoadedSong['media'] = {}
  for (const [role, name] of Object.entries(opened.manifest.files)) {
    media[role as keyof LoadedSong['media']] = server.mediaUrl(songId, name)
  }
  // A line too long for one row of the screen is sung as several.
  const lyrics = { ...opened.lyrics, lines: breakLongLines(opened.lyrics.lines) }
  // Voices in a video's opening scene are not notes of the song: nobody is asked to sing them.
  const span = opened.manifest.span
  const inSong = span ? opened.melody.notes.filter((note) => note.t >= span.start && note.t < span.end) : opened.melody.notes
  // Nor is a bass line left in the vocal track during an instrumental stretch.
  // (A song edited by hand has had its notes chosen by a person: none are dropped for them.)
  const melody = { ...opened.melody, notes: opened.manifest.edited ? inSong : dropStrayNotes(inSong, lyrics.lines) }
  return { manifest: opened.manifest, melody, lyrics, media }
}

/** A song as the editor works on it: every note the file has, and the lines as they are sung. */
async function loadForEditing(songId: string): Promise<LoadedSong> {
  const loaded = await load(songId)
  const opened = await library.open(songId)
  return { ...loaded, melody: opened.melody }
}

/**
 * Look for a shared chart for a song and, if one fits, save the song with it.
 * Saved the way a hand edit is: the song as it was is kept beside it.
 */
async function useSharedChart(songId: string): Promise<void> {
  const opened = await library.open(songId)
  const source = opened.manifest.source
  if (source.kind !== 'youtube') return
  const song: SongEdit = { lines: opened.lyrics.lines, notes: opened.melody.notes, span: opened.manifest.span ?? null }
  const found = await withChart(source.videoId, opened.manifest.duration, song)
  console.log(`Shared chart for ${songId}: ${found.outcome}`)
  if (found.song) await saveEdit(songId, found.song)
}

/** Write an edit made by hand into the song's file. The song processor does the writing; the original is kept beside it. */
async function saveEdit(songId: string, changes: SongEdit): Promise<void> {
  const file = library.fileOf(songId)
  if (!file) throw new Error('That song is no longer in the library.')
  const draft = path.join(app.getPath('userData'), 'cache', `edit-${songId}.json`)
  await fs.mkdir(path.dirname(draft), { recursive: true })
  await fs.writeFile(draft, JSON.stringify(changes))
  try {
    await pipeline.run(['edit', '--song', file, '--changes', draft], () => undefined).done
    await library.register(file)
    publish()
  } finally {
    await fs.rm(draft, { force: true })
  }
}

/**
 * The song's audio moved up or down by `semitones`, and for practice slowed
 * to `tempo` percent of its speed: made once per song, key and speed, then reused.
 */
async function keyedMedia(songId: string, semitones: number, tempo: number = 100): Promise<KeyedMedia> {
  const manifest = library.get(songId)
  if (!manifest) throw new Error('That song is not in the library.')
  const shift = Math.round(semitones)
  if (!Number.isFinite(shift) || Math.abs(shift) > MAX_KEY_SHIFT) throw new Error('That key is out of range.')
  const { instrumental, vocals } = manifest.files
  if (!instrumental) throw new Error('This song file has no backing track.')
  const dir = library.unpackedDir(songId)
  if (!isTempoPercent(tempo)) throw new Error('That speed is not on offer.')
  if (shift !== 0 || tempo !== 100) {
    await keyShifter.ensure(dir, { instrumental, vocals }, shift, false, tempo)
    // Someone adjusting the key usually presses again: have the next step ready.
    if (tempo === 100) keyShifter.warm(dir, { instrumental, vocals }, shift)
  }
  const name = (role: 'instrumental' | 'vocals', original: string) => (shift === 0 && tempo === 100 ? original : keyedName(role, shift, tempo))
  return { instrumental: server.mediaUrl(songId, name('instrumental', instrumental)), ...(vocals ? { vocals: server.mediaUrl(songId, name('vocals', vocals)) } : {}) }
}

/** The history of performances, and the covers: listing, playing, deleting and saving to a file. */
function registerPerformanceIpc(): void {
  ipcMain.handle('performance:list', (): Performance[] => performances.list())
  ipcMain.handle('performance:save', (_event, draft: unknown, wav?: ArrayBuffer | null): Promise<Performance> => performances.add(draft, wav ? new Uint8Array(wav) : null))
  ipcMain.handle('performance:audio', (_event, id: string, which?: CoverSound) => performances.coverBytes(String(id), which === 'original' || which === 'polished' ? which : undefined))
  // A polished copy of a cover, made in the window, kept beside the recording; and going back to the recording.
  ipcMain.handle('performance:polish', (_event, id: string, wav: ArrayBuffer, settings: unknown) => performances.polish(String(id), new Uint8Array(wav), settings))
  ipcMain.handle('performance:unpolish', (_event, id: string) => performances.unpolish(String(id)))
  ipcMain.handle('performance:deleteCover', (_event, id: string) => performances.deleteCover(String(id)))
  ipcMain.handle('performance:remove', (_event, id: string) => performances.remove(String(id)))
  ipcMain.handle('performance:reveal', async (_event, id?: string) => {
    const file = id ? performances.coverPath(String(id)) : null
    if (file) return shell.showItemInFolder(file)
    await fs.mkdir(performances.coversDir, { recursive: true })
    await shell.openPath(performances.coversDir)
  })

  // The music a cover was sung to, in the key it was sung in, and the song's own vocal to compare loudness with.
  ipcMain.handle('performance:music', async (_event, id: string): Promise<CoverMusic | null> => {
    const performance = performances.get(String(id))
    const manifest = performance && library.get(performance.songId)
    if (!performance || !manifest?.files.instrumental) return null
    await library.open(manifest.id) // unpacked, so its audio can be read
    const keyed = await keyedMedia(manifest.id, performance.key)
    return { backing: keyed.instrumental, vocals: manifest.files.vocals ? server.mediaUrl(manifest.id, manifest.files.vocals) : null, span: manifest.span ?? null }
  })

  // Save a finished cover where the user chooses. The window hands over the sound as a WAV file;
  // it is written as it is, or as M4A when that is the format chosen.
  ipcMain.handle('performance:export', async (_event, wav: ArrayBuffer, name: string, title: string): Promise<CoverSaved> => {
    const bytes = new Uint8Array(wav)
    const header = readWavHeader(bytes)
    if (!window || !header) throw new Error('That is not a sound file.')
    const base = String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120) || 'Cover'
    const m4a = existsSync(FFMPEG)
    const picked = await dialog.showSaveDialog(window, {
      title: String(title ?? '').slice(0, 80) || 'Save cover',
      defaultPath: `${base}.${m4a ? 'm4a' : 'wav'}`,
      filters: [...(m4a ? [{ name: 'M4A (AAC)', extensions: ['m4a'] }] : []), { name: 'WAV', extensions: ['wav'] }],
    })
    if (picked.canceled || !picked.filePath) return { status: 'cancelled' }
    let target = picked.filePath
    const chosen = path.extname(target).toLowerCase()
    if (chosen !== '.wav' && !(m4a && chosen === '.m4a')) target += m4a ? '.m4a' : '.wav'
    if (target.toLowerCase().endsWith('.wav')) {
      await fs.writeFile(target, bytes)
    } else {
      const draft = path.join(app.getPath('userData'), 'cache', `export-${process.pid}-${Date.now()}.wav`)
      await fs.mkdir(path.dirname(draft), { recursive: true })
      await fs.writeFile(draft, bytes)
      try {
        await ffmpeg(['-i', draft, '-c:a', 'aac', '-b:a', header.channels === 1 ? '160k' : '256k', '-movflags', '+faststart', target])
      } finally {
        await fs.rm(draft, { force: true })
      }
    }
    return { status: 'saved', file: path.basename(target) }
  })
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => snapshot())

  // What to show someone whose phone will not connect: the address to type, others to try, and the firewall.
  ipcMain.handle('remote:help', async (): Promise<RemoteHelp> => {
    await learnRoute()
    const url = server.remoteUrl
    return { url, others: otherAddresses().map((address) => url.replace(lanAddress(), address)), firewall: await firewallState() }
  })
  // Experimental direct link: the window's answer to a phone's offer, and the readings that then arrive over it.
  ipcMain.on('direct:answer', (_event, id: string, sdp: string | null) => {
    const answer = directOffers.get(String(id))
    directOffers.delete(String(id))
    answer?.(typeof sdp === 'string' && sdp.length <= MAX_DESCRIPTION ? sdp : null)
  })
  ipcMain.on('direct:mic', (_event, client: string, readings: unknown) => server.directMic(String(client).slice(0, 64), readings))
  // Remove a phone. Blocked, it stays out until the app is restarted; otherwise it may ask to come back in.
  ipcMain.handle('phones:boot', (_event, id: string, block?: boolean) => {
    const client = String(id).slice(0, 64)
    const blocked = server.boot(client, block !== false)
    // A phone that was removed stops watching too: the picture goes straight to it, not through the server.
    window?.webContents.send('watch-bye', client, blocked ? 'blocked' : 'away')
  })
  // The waiting room: whether phones have to ask, who may answer, and the answers themselves.
  ipcMain.handle('door:set', (_event, ask: boolean, guests: boolean) => {
    server.setDoor(ask === true, guests === true)
    void fs.writeFile(doorFile, JSON.stringify({ ask: ask === true, guests: ask === true && guests === true })).catch(() => undefined)
  })
  ipcMain.handle('door:answer', (_event, key: string, letIn: boolean) => server.answerDoor(String(key).slice(0, 64), letIn === true))
  ipcMain.handle('door:letAll', () => server.letEveryoneIn())

  // The watch party (see src/shared/watchParty.ts). Off until the host starts one, and never with the cloud switched off.
  ipcMain.handle('watch:get', () => watchInfo())
  ipcMain.handle('watch:start', () => {
    if (cloudAllowed() && !watchKey) {
      watchKey = randomBytes(16).toString('base64url')
      syncRelay()
    }
    return watchInfo()
  })
  ipcMain.handle('watch:stop', () => {
    if (watchKey) endWatchParty()
    return watchInfo()
  })
  // The window's answer to a viewer's offer.
  ipcMain.on('watch:answer', (_event, id: string, reply: unknown) => {
    const answer = watchOffers.get(String(id))
    watchOffers.delete(String(id))
    const { sdp, refused } = (reply ?? {}) as Record<string, unknown>
    if (typeof sdp === 'string' && sdp.length <= MAX_WATCH_DESCRIPTION) answer?.({ sdp })
    else answer?.({ refused: REFUSALS.find((why) => why === refused) ?? 'busy' })
  })
  ipcMain.handle('remote:openFirewall', () => openFirewall(app.getPath('exe'), server.ports))
  ipcMain.handle('remote:get', () => remoteInfo())
  ipcMain.handle('charts:use', (_event, on: boolean) => {
    settings.sharedCharts = features.sharedCharts && on === true
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    publish()
  })
  ipcMain.handle('remote:setVia', (_event, via: RemoteVia) => {
    settings.remoteVia = via === 'internet' && cloudAllowed() ? 'internet' : 'local'
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    syncRelay()
    return remoteInfo()
  })
  // The one switch over everything that uses Open Karaoke's servers (see ./cloud).
  ipcMain.handle('cloud:set', async (_event, on: boolean) => {
    settings.cloud = on === true
    setCloudAllowed(settings.cloud)
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    // Off: a watch party ends and the line to the relay is closed at once. On: it opens again only if the internet link was chosen.
    if (!settings.cloud && watchKey) endWatchParty()
    syncRelay()
    publish()
    window?.webContents.send('remote', await remoteInfo())
  })

  ipcMain.handle('video:info', (_event, url: string) => {
    if (!parseYouTubeUrl(url)) throw new Error('Open a YouTube video first.')
    return pipeline.info(url)
  })

  ipcMain.handle('video:add', (_event, request: AddUrlRequest) => {
    const videoId = parseYouTubeUrl(request.url)
    if (!videoId) throw new Error('Open a YouTube video first.')
    const title = request.title || 'New song'
    const names = request.namesEdited ? { title: request.title, artist: request.artist } : undefined
    ensureProcessing(videoId, watchUrl(videoId), title, request.thumbnail ?? null, names)
    if (!request.libraryOnly) {
      queue.add({ singer: request.singer, songId: videoId, title, artist: request.artist ?? '', thumbnail: request.thumbnail ?? null, key: request.key ?? rememberedKey(request.singer, videoId) })
    }
  })

  ipcMain.handle('file:import', async (): Promise<ImportResult> => {
    if (!window) return { status: 'cancelled' }
    const picked = await dialog.showOpenDialog(window, {
      title: 'Import a song',
      message: 'Choose an audio or video file to turn into a karaoke song.',
      buttonLabel: 'Import',
      properties: ['openFile'],
      filters: [{ name: 'Audio or video', extensions: ['mp3', 'm4a', 'wav', 'flac', 'aac', 'ogg', 'aiff', 'mp4', 'mov', 'mkv', 'webm'] }],
    })
    const file = picked.filePaths[0]
    if (picked.canceled || !file) return { status: 'cancelled' }
    const title = path.parse(file).name
    // Same id the pipeline will compute, so the job and the finished song line up.
    const songId = createHash('sha1').update(await fs.readFile(file)).digest('hex').slice(0, 11)
    if (library.has(songId)) return { status: 'exists', title: library.get(songId)?.title ?? title }
    jobs.start({ songId, title, thumbnail: null, args: ['--input-file', file] })
    return { status: 'started', title }
  })

  ipcMain.handle('queue:add', (_event, songId: string, singer: string, key?: number) => void queueSong(songId, singer, key))
  ipcMain.handle('queue:key', (_event, id: string, key: number) => setEntryKey(id, key))
  ipcMain.handle('queue:remove', (_event, id: string) => queue.remove(id))
  ipcMain.handle('queue:move', (_event, id: string, delta: number) => queue.move(id, delta))

  ipcMain.handle('stage:next', async (): Promise<LoadedSong | null> => {
    const entry = queue.next((songId) => library.has(songId))
    if (entry) noteSung(entry.songId, library.get(entry.songId)?.artist ?? '')
    return entry ? load(entry.songId) : null
  })

  ipcMain.handle('stage:sing', async (_event, songId: string, singer: string): Promise<LoadedSong> => {
    const manifest = library.get(songId)
    if (!manifest) throw new Error('That song is not in the library.')
    const loaded = await load(songId)
    noteSung(songId, manifest.artist)
    queue.playNow({ singer: singer || 'You', songId, title: manifest.title, artist: manifest.artist, thumbnail: null, key: rememberedKey(singer || 'You', songId) })
    return loaded
  })

  ipcMain.handle('stage:finish', () => queue.finish())

  // A finished run goes on the song's board. The answer says what it achieved.
  ipcMain.handle('score:record', (_event, songId: string, singer: string, score: number, key: number, mode?: ScoringMode): Standing => {
    if (!library.has(songId)) throw new Error('That song is not in the library.')
    if (typeof score !== 'number' || !Number.isFinite(score)) throw new Error('That is not a score.')
    const result = recordScore(scores[songId], { singer: String(singer ?? '').slice(0, 24), score, at: new Date().toISOString(), key: Math.round(Number(key) || 0), ...(mode === 'easy' ? { mode } : {}) })
    scores[songId] = result.scores
    void fs.writeFile(scoresFile, JSON.stringify(scores)).catch(() => undefined)
    publish()
    return result.standing
  })
  ipcMain.handle('settings:scoring', (_event, mode: ScoringChoice) => setScoring(mode))
  ipcMain.handle('settings:efficiency', (_event, on: boolean, keepVideo?: boolean) => setEfficiency(on, keepVideo))
  ipcMain.handle('search', (_event, query: string) => {
    const text = String(query ?? '').trim().slice(0, 120)
    return text.length < 2 ? [] : search(text)
  })
  ipcMain.handle('recommend', () => recommendations())
  ipcMain.handle('score:get', (_event, songId: string): SongScores | null => scores[songId] ?? null)

  // The song's audio in another key. Rendered once per song and key, then reused.
  ipcMain.handle('song:key', (_event, songId: string, semitones: number, tempo?: number): Promise<KeyedMedia> => keyedMedia(songId, semitones, tempo ?? 100))
  // A song opened for practice: the same as for singing, but the queue and what is "now playing" are left alone.
  ipcMain.handle('practice:open', (_event, songId: string): Promise<LoadedSong> => load(String(songId)))

  // The singing screen reports what it is doing; phones show controls to match.
  ipcMain.on('stage:status', (_event, status: StageStatus) => {
    stageStatus = status
    // Efficiency mode: songs are not processed while one is being sung.
    if (!holdProcessing()) server.broadcast()
  })

  ipcMain.on('mic:devices', (_event, mics: MicDevice[], micIds: string[]) => {
    micState = { mics: Array.isArray(mics) ? mics.slice(0, 20) : [], micIds: Array.isArray(micIds) ? micIds.map(String) : [] }
    server.broadcast()
  })

  ipcMain.handle('editor:open', (_event, songId: string) => loadForEditing(songId))
  ipcMain.handle('editor:save', (_event, songId: string, changes: SongEdit) => saveEdit(songId, changes))
  ipcMain.handle('update:get', () => updateStatus)
  ipcMain.handle('update:check', () => checkNow())
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('mic:allow', async () => {
    return process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true
  })

  ipcMain.handle('song:reveal', (_event, songId: string) => {
    const file = library.fileOf(songId)
    if (file) shell.showItemInFolder(file)
  })

  ipcMain.handle('song:delete', async (_event, songId: string) => {
    const file = await library.forget(songId)
    genres.forget(songId)
    if (file) await shell.trashItem(file) // recoverable from the Trash
    publish()
  })

  ipcMain.handle('job:dismiss', (_event, songId: string) => jobs.dismiss(songId))
}

/**
 * Japanese songs processed before the app knew about furigana get it added
 * now, one at a time in the background. Each song file is rewritten once and
 * marked, so this does nothing on later starts.
 */
async function addMissingFurigana(): Promise<void> {
  for (const song of library.list()) {
    const manifest = library.get(song.id)
    const file = library.fileOf(song.id)
    if (!manifest || !file || manifest.language !== 'ja' || manifest.hasFurigana !== undefined) continue
    // Not while a song is being sung in efficiency mode: this can wait.
    while (jobs.held) await new Promise((resolve) => setTimeout(resolve, 3000))
    try {
      await pipeline.run(['furigana', '--song', file], () => undefined).done
      await library.register(file)
      publish()
    } catch (error) {
      console.error('Could not add furigana to %s:', manifest.title, error)
    }
  }
}

/**
 * A certificate for the https copy of the phone remote.
 *
 * Phone browsers only allow microphone access on https pages. A home network
 * has no way to get a publicly trusted certificate, so the app makes its own
 * (with the system's `openssl`), valid for this Mac's address. Phones show a
 * warning the first time; accepting it once is enough.
 */
function ownCertificate(): { key: Buffer; cert: Buffer } | null {
  const dir = path.join(app.getPath('userData'), 'certificate')
  const address = lanAddress()
  const files = { key: path.join(dir, 'key.pem'), cert: path.join(dir, 'cert.pem'), made: path.join(dir, 'address.txt') }
  try {
    const current = existsSync(files.made) && readFileSync(files.made, 'utf8') === address
    if (!current) {
      mkdirSync(dir, { recursive: true })
      // macOS always has this one. Elsewhere, whichever `openssl` is installed (Windows has none by default).
      execFileSync(process.platform === 'darwin' ? '/usr/bin/openssl' : 'openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '397',
        '-keyout', files.key, '-out', files.cert,
        '-subj', '/CN=Open Karaoke',
        '-addext', `subjectAltName=IP:${address},IP:127.0.0.1,DNS:localhost`,
      ], { stdio: 'ignore' })
      writeFileSync(files.made, address)
    }
    return { key: readFileSync(files.key), cert: readFileSync(files.cert) }
  } catch (error) {
    console.error('Could not make a certificate, so phones cannot be used as microphones:', error)
    return null
  }
}

// ---------------------------------------------------------------- window

function createWindow(): void {
  window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#07051a', // the night sky's own colour, so the window never flashes grey
    titleBarStyle: 'hiddenInset',
    autoHideMenuBar: true, // Windows and Linux: no File/Edit/View strip above the sky (Alt shows it)
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      webviewTag: true, // the embedded YouTube browser
      sandbox: false,
      autoplayPolicy: 'no-user-gesture-required', // songs start once loaded, not on a click
      // Keep lyrics, scoring and the clock running when another window covers this one.
      backgroundThrottling: false,
    },
  })

  // The embedded browser shows a public website: give it no access to the app.
  window.webContents.on('will-attach-webview', (_event, preferences, params) => {
    delete preferences.preload
    preferences.nodeIntegration = false
    preferences.contextIsolation = true
    params.partition = YOUTUBE_PARTITION
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.on('closed', () => (window = null))

  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(path.join(__dirname, '../renderer/index.html'))
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})

app.whenReady().then(async () => {
  // Only our own window may use the microphone; the YouTube pane may not.
  session.defaultSession.setPermissionRequestHandler((contents, permission, allow) => {
    const own = contents === window?.webContents
    // Capturing the window is only ever for a watch party, and only while one is on.
    allow(own && (permission === 'media' || (permission === 'display-capture' && watchKey != null)))
  })
  // A watch party sends out this window's own picture and its own sound: never the rest of the
  // screen, and never what other apps are playing. Asked for by anything else, or with no party on, the answer is no.
  session.defaultSession.setDisplayMediaRequestHandler((request, grant) => {
    const frame = window && !window.isDestroyed() ? window.webContents.mainFrame : null
    if (!watchKey || !frame || request.frame !== frame) return grant(null)
    // `enableLocalEcho`: the room goes on hearing the music while it is also sent. Left out, the window
    // falls silent here for as long as it is captured. (`UTABAKO_WATCH_SILENT=1` leaves it out on purpose,
    // so a test copy can send real sound without playing it aloud; `--mute-audio` would silence what is sent, too.)
    grant({ video: frame, audio: frame, enableLocalEcho: process.env.UTABAKO_WATCH_SILENT !== '1' })
  })
  session.fromPartition(YOUTUBE_PARTITION).setPermissionRequestHandler((_contents, permission, allow) => {
    allow(permission === 'fullscreen')
  })

  await library.scan()
  await learnRoute()
  await server.start()
  syncRelay()
  const certificate = ownCertificate()
  if (certificate) await server.startSecure(certificate).catch(() => undefined)
  registerIpc()
  registerPerformanceIpc()
  createWindow()
  void addMissingFurigana()
  findGenres()
  // An installed app sets up its Python libraries the first time it is used
  // (about 1 GB). Starting that now means the first search does not wait for all of it.
  if (app.isPackaged) {
    const notReady = (error: unknown): void => console.error('Song processor is not ready:', error instanceof Error ? error.message : error)
    try {
      void pipeline.run(['--help'], () => undefined).done.catch(notReady)
    } catch (error) {
      notReady(error) // no `uv` on this computer: the app still starts, and searching says what is missing
    }
  }
  startUpdates({
    window: () => window,
    busy: () => stageStatus.phase !== 'idle' || jobs.list().some((job) => job.status !== 'failed'),
    notice: (status) => {
      updateStatus = status
      window?.webContents.send('update', status)
    },
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  relay.stop()
  processingHold.set(false)
  jobs.stopAll()
  server.stop()
})
