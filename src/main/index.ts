import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { MAX_DESCRIPTION } from '@shared/directLink'
import { existsSync, mkdirSync, promises as fs, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell, systemPreferences } from 'electron'
import QRCode from 'qrcode'
import { MAX_KEY_SHIFT, type AddUrlRequest, type AppState, type BoardAnswer, type CloudResult, type PublishResult, type ShareInfo, type TurnInfo, type ImportResult, type KeyedMedia, type LoadedSong, type MicDevice, type QueueItem, type RemoteHelp, type RemoteInfo, type RemoteVia, type SearchResult, type StageStatus, type UpdateStatus } from '@shared/types'
import type { SongEdit } from '@shared/edit'
import type { SharedChart } from '@shared/chart'
import { breakLongLines } from '@shared/lineBreaks'
import { dropStrayNotes } from '@shared/strayNotes'
import { keyMemoryName } from '@shared/keyMemory'
import { pickArtists, pickNewSongs, type Recommendation, type SungSong } from '@shared/recommend'
import type { CoverMusic, CoverSaved, Performance } from '@shared/performance'
import { recordScore, type SongScores, type Standing } from '@shared/scoreboard'
import { DEFAULT_SCORING, SCORING_CHOICES, type ScoringChoice, type ScoringMode } from '@shared/scoring'
import { readWavHeader } from '@shared/wav'
import { parseYouTubeUrl, watchUrl } from '@shared/youtube'
import { FFMPEG, isKeyedName, KeyShifter, keyedName } from './keyshift'
import { isTempoPercent } from '@shared/tempo'
import { Genres } from './genres'
import { Library } from './library'
import { PerformanceStore } from './performances'
import { JobRunner, ownTools, Pipeline } from './pipeline'
import { SingQueue, type QueueEntry } from './queue'
import { ChartLinks, reportChart, shareChart, withChart } from './charts'
import { fetchBoard, fetchReplay, publishScore, Turns } from './scores'
import { cleanNickname } from '@shared/account'
import type { Replay } from '@shared/publicScore'
import { SCORING_MODES } from '@shared/scoring'
import { toChart } from '@shared/chart'
import { shareBar, sharesLyrics, summarize } from '@shared/chartShare'
import { cloudAllowed, readCloudSetting, setCloudAllowed } from './cloud'
import { firewallState, openFirewall } from './firewall'
import { lanAddress, learnRoute, otherAddresses } from './network'
import { Account } from './account'
import { isProvider } from '@shared/account'
import { RELAY, Relay } from './relay'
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
const settings: { scoring: ScoringChoice; remoteVia: RemoteVia; cloud: boolean; sharedCharts: boolean; publicScores: boolean } = { scoring: DEFAULT_SCORING, remoteVia: 'local', cloud: true, sharedCharts: false, publicScores: false }
try {
  const saved = JSON.parse(readFileSync(settingsFile, 'utf8')) as { scoring?: unknown; remoteVia?: unknown; cloud?: unknown; sharedCharts?: unknown; publicScores?: unknown }
  settings.scoring = SCORING_CHOICES.find((choice) => choice === saved.scoring) ?? DEFAULT_SCORING
  settings.remoteVia = saved.remoteVia === 'internet' ? 'internet' : 'local'
  settings.cloud = readCloudSetting(saved.cloud)
  setCloudAllowed(settings.cloud)
  settings.sharedCharts = saved.sharedCharts === true
  settings.publicScores = saved.publicScores === true
} catch {
  // first run: the relaxed game
}
/**
 * The app's own account, for publishing. The session is sealed with the operating
 * system's secure store; on Linux with no keyring Electron would fall back to plain
 * text, which does not count, so there the sign-in is not kept between runs.
 */
const account = new Account(
  path.join(app.getPath('userData'), 'account.bin'),
  RELAY,
  {
    available: async () => (await app.whenReady(), await safeStorage.isAsyncEncryptionAvailable()) && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    seal: (text) => safeStorage.encryptStringAsync(text),
    open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result,
  },
  (address) => shell.openExternal(address),
  () => window?.webContents.send('account', account.state()),
  cloudAllowed,
)

function setScoring(mode: unknown): boolean {
  const known = SCORING_CHOICES.find((candidate) => candidate === mode)
  if (!known) return false
  settings.scoring = known
  void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
  publish()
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
    if (settings.sharedCharts && cloudAllowed()) void useSharedChart(manifest.id).catch((error: unknown) => console.error('Could not use a shared chart:', error))
  },
)

/** Offers of a direct link that the window has yet to answer. */
const directOffers = new Map<string, (answer: string | null) => void>()

const server = new LocalServer({
  remotePage: bundled('resources', 'remote', 'index.html'),
  state: () => snapshot(),
  // A phone is told of the latest run it could publish, and may collect its own (and only its own).
  latestTurn: () => {
    const turn = turns.latest
    return turn && turn.owner ? { id: turn.id, entry: turn.entry, score: Math.round(turn.score) } : null
  },
  claimTurn: (id, client) => {
    const turn = turns.get(id)
    if (!turn || turn.spent || !client || turn.owner !== client) return null
    return turns.submission(turn, turn.singer)
  },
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

// The line to the internet relay, for phones that are not on this network. Off unless chosen.
const relay = new Relay(
  () => ({ origin: `http://127.0.0.1:${server.port}`, token: server.remoteToken, key: server.relayKey }),
  () => void remoteInfo().then((remote) => window?.webContents.send('remote', remote)),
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
    ...micState,
    scoring: settings.scoring,
    cloud: settings.cloud,
    sharedCharts: settings.sharedCharts,
    publicScores: settings.publicScores,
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
  if (!found.song) return
  await saveEdit(songId, found.song)
  // Which chart it was, so it can be rated (and, later, so scores go on that chart's board).
  chartLinks.set(songId, found.from ? { ...found.from, mine: false } : null)
}

/** Songs being sung for a public score, and the runs just finished. */
const turns = new Turns()

/** Which shared chart each song is using. */
const chartLinks = new ChartLinks(path.join(app.getPath('userData'), 'chart-links.json'))

/** A song's chart as it would be shared, with what the editor needs to say about it first. */
async function chartToShare(songId: string): Promise<{ info: ShareInfo; chart: SharedChart | null }> {
  const opened = await library.open(songId)
  const source = opened.manifest.source
  const videoId = source.kind === 'youtube' ? source.videoId : null
  const link = chartLinks.of(songId)
  const signedIn = (await account.known()).account
  const chart = videoId ? await toChart({ lines: opened.lyrics.lines, notes: opened.melody.notes, span: opened.manifest.span ?? null }, videoId, opened.manifest.duration, sharesLyrics(opened.lyrics.source)) : null
  // A chart the song was given, untouched since, is somebody else's work: it can be rated, not shared again.
  const bar = shareBar(videoId, opened.manifest.edited === true) ?? (link && !link.mine ? 'someone else’s' : !cloudAllowed() ? 'cloud off' : !signedIn ? 'signed out' : null)
  const counts = chart ? summarize(chart) : { notes: 0, lines: 0 }
  return { info: { bar, nickname: signedIn?.nickname ?? '', ...counts, link: link ? { version: link.version, author: link.author, mine: link.mine, said: link.said } : null }, chart }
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
  ipcMain.handle('performance:audio', (_event, id: string) => performances.coverBytes(String(id)))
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
  // Answer at once with what is known, and ask the relay in the background: its answer arrives as an `account` event.
  ipcMain.handle('account:get', () => {
    void account.refresh()
    return account.known()
  })
  ipcMain.handle('account:signIn', (_event, provider: unknown, landing: unknown) => (isProvider(provider) ? account.signIn(provider, String(landing ?? '').slice(0, 300)) : false))
  ipcMain.handle('account:cancel', () => account.cancel())
  ipcMain.handle('account:signOut', () => account.signOut())
  ipcMain.handle('account:rename', (_event, nickname: unknown) => account.rename(String(nickname ?? '').slice(0, 200)))
  ipcMain.handle('account:delete', () => account.remove())
  ipcMain.handle('account:policy', (_event, page: unknown) => cloudAllowed() && shell.openExternal(`${RELAY}/${page === 'terms' ? 'terms' : 'privacy'}`))
  ipcMain.handle('phones:boot', (_event, id: string) => server.boot(String(id).slice(0, 64)))
  ipcMain.handle('remote:openFirewall', () => openFirewall(app.getPath('exe'), server.ports))
  ipcMain.handle('remote:get', () => remoteInfo())
  ipcMain.handle('charts:use', (_event, on: boolean) => {
    settings.sharedCharts = on === true
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    publish()
  })
  ipcMain.handle('remote:setVia', (_event, via: RemoteVia) => {
    settings.remoteVia = via === 'internet' && cloudAllowed() ? 'internet' : 'local'
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    if (settings.remoteVia === 'internet') relay.start()
    else relay.stop()
    return remoteInfo()
  })
  // The one switch over everything that uses Open Karaoke's servers (see ./cloud).
  ipcMain.handle('cloud:set', async (_event, on: boolean) => {
    settings.cloud = on === true
    setCloudAllowed(settings.cloud)
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    // Off: the line to the relay is closed at once. On: it opens again only if the internet link was chosen.
    if (settings.cloud && settings.remoteVia === 'internet') relay.start()
    else relay.stop()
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
    server.broadcast()
  })

  ipcMain.on('mic:devices', (_event, mics: MicDevice[], micIds: string[]) => {
    micState = { mics: Array.isArray(mics) ? mics.slice(0, 20) : [], micIds: Array.isArray(micIds) ? micIds.map(String) : [] }
    server.broadcast()
  })

  ipcMain.handle('editor:open', (_event, songId: string) => loadForEditing(songId))
  ipcMain.handle('editor:save', async (_event, songId: string, changes: SongEdit) => {
    await saveEdit(songId, changes)
    // Edited by hand, the song is no longer the shared chart it was given or became: it is its owner's own again.
    chartLinks.set(songId, null)
  })
  ipcMain.handle('scores:use', (_event, on: boolean) => {
    settings.publicScores = on === true
    void fs.writeFile(settingsFile, JSON.stringify(settings)).catch(() => undefined)
    publish()
  })
  // A song starts: if public scores are on and it is using a shared chart, ask for its start ticket.
  ipcMain.handle('turn:start', (_event, songId: string) => turns.begin(String(songId), chartLinks.of(String(songId))?.id ?? null, settings.publicScores && cloudAllowed()))
  // A song was sung through: keep the run so its singer can choose to publish it.
  ipcMain.handle('turn:finish', async (_event, run: { songId?: unknown; singer?: unknown; key?: unknown; mode?: unknown; trace?: unknown; score?: unknown }): Promise<TurnInfo | null> => {
    const mode = SCORING_MODES.find((known) => known === run?.mode)
    if (!mode || typeof run.score !== 'number') return null
    const entry = queue.nowPlaying?.id ?? ''
    const owner = owners.get(entry) ?? ''
    const turn = await turns.finish({ songId: String(run.songId), entry, owner, singer: String(run.singer ?? '').slice(0, 40), key: Math.round(Number(run.key) || 0), mode, trace: run.trace, score: run.score })
    if (!turn) return null
    // The phone that queued the song hears that its turn can be published.
    server.broadcast()
    return { id: turn.id, byPhone: Boolean(owner) }
  })
  ipcMain.handle('turn:publish', async (_event, turnId: string, singer: string): Promise<PublishResult> => {
    const turn = turns.get(String(turnId))
    const name = cleanNickname(singer)
    if (!turn || turn.spent || !name) return { ok: false, why: 'not allowed' }
    // A turn that a phone queued is that phone's singer's to publish, from their own phone and under
    // their own account. The computer's account never publishes it for them.
    if (turn.owner) return { ok: false, why: 'not allowed' }
    if (!cloudAllowed()) return { ok: false, why: 'cloud off' }
    const authorization = await account.authorization()
    // Asked before the ticket is spent: signing in and trying again still works.
    if (!authorization) return { ok: false, why: 'signed out' }
    const result = await publishScore(turns.submission(turn, name), authorization)
    server.broadcast()
    return result
  })
  ipcMain.handle('scores:board', async (_event, songId: string): Promise<BoardAnswer> => {
    const manifest = library.get(String(songId))
    if (!manifest || manifest.source.kind !== 'youtube') return { state: 'none' }
    const board = await fetchBoard(manifest.source.videoId, chartLinks.of(String(songId))?.id ?? null)
    return board ? { state: 'ok', title: manifest.title, board } : { state: 'failed' }
  })
  ipcMain.handle('scores:replay', (_event, scoreId: string): Promise<Replay | null> => fetchReplay(String(scoreId)))
  ipcMain.handle('charts:shareInfo', async (_event, songId: string): Promise<ShareInfo> => (await chartToShare(String(songId))).info)
  ipcMain.handle('charts:share', async (_event, songId: string): Promise<CloudResult> => {
    const { info, chart } = await chartToShare(String(songId))
    if (info.bar === 'cloud off' || info.bar === 'signed out') return { ok: false, why: info.bar }
    if (info.bar || !chart) return { ok: false, why: 'not allowed' }
    const shared = await shareChart(chart, await account.authorization())
    if (!shared.ok) return shared
    chartLinks.set(String(songId), { ...shared.meta, author: info.nickname, mine: true })
    return { ok: true, version: shared.meta.version }
  })
  ipcMain.handle('charts:rate', async (_event, songId: string, good: boolean): Promise<CloudResult> => {
    const link = chartLinks.of(String(songId))
    if (!link || link.mine) return { ok: false, why: 'not allowed' }
    const refused = await reportChart(link.id, good === true, await account.authorization())
    if (refused) return { ok: false, why: refused }
    chartLinks.set(String(songId), { ...link, said: good === true ? 'good' : 'bad' })
    return { ok: true }
  })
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
    allow(permission === 'media' && contents === window?.webContents)
  })
  session.fromPartition(YOUTUBE_PARTITION).setPermissionRequestHandler((_contents, permission, allow) => {
    allow(permission === 'fullscreen')
  })

  // Whether the saved sign-in still stands; nothing waits on the answer.
  void account.refresh()
  await library.scan()
  await learnRoute()
  await server.start()
  if (cloudAllowed() && settings.remoteVia === 'internet') relay.start()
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
  jobs.stopAll()
  server.stop()
})
