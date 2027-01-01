/**
 * A shared chart: one person's fine-tuned timings and pitch map for a
 * recording, in a form that can be passed around without passing the song.
 *
 * A chart holds no words. For the lyrics it has only numbers: when each line
 * and word starts, how long it lasts, and how many characters it is; plus a
 * fingerprint of the text those numbers were made against. Whoever uses a
 * chart already has the words (their own copy of the song does), and the
 * chart is laid over them only if the fingerprint matches. Furigana are kept
 * as positions and kana.
 *
 * It holds the melody as notes, and where in the recording the song starts
 * and ends. No audio, no video, no picture.
 */
import type { SongEdit } from './edit'
import type { LyricLine, Note } from './types'

export interface SharedChart {
  format: 1
  /** The YouTube video the recording came from. */
  videoId: string
  /** The recording's length in seconds: a chart is only used on a recording of the same length. */
  audioSeconds: number
  /** Null when only the pitch map is shared (lyrics that were transcribed by ear belong to nobody's database). */
  lyrics: {
    /** SHA-256 of the text the timings were made against (see `textOf`). */
    hash: string
    lines: ChartLine[]
  } | null
  /** Each note as [start, length, MIDI pitch]. */
  notes: [number, number, number][]
  span: { start: number; end: number } | null
}

export interface ChartLine {
  s: number
  e: number
  /** Each word as [start, length in seconds, length in characters]. */
  w: [number, number, number][]
  /** Each reading as [first character, one past the last, kana]. */
  r?: [number, number, string][]
}

/** A recording counts as the same one if its length is within this many seconds. */
export const SAME_LENGTH = 1.5
const MOST_LINES = 3000
const MOST_NOTES = 30000
/** Readings are kana and nothing else, so a chart cannot carry words in them. */
const KANA = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]{1,24}$/
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

const round = (seconds: number) => Math.round(seconds * 1000) / 1000
const lengthOf = (text: string) => Array.from(text).length

/** The text a set of lines holds, as it is fingerprinted: each line's words run together, one line per line. */
export const textOf = (lines: LyricLine[]): string => lines.map((line) => line.words.map((word) => word.text).join('')).join('\n')

/** SHA-256 of `text`, in hex. */
export async function fingerprint(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.normalize('NFC')))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The chart for a song as it stands.
 * @param withLyrics false for songs whose words were transcribed: only the pitch map is shared
 */
export async function toChart(song: SongEdit, videoId: string, audioSeconds: number, withLyrics: boolean): Promise<SharedChart> {
  return {
    format: 1,
    videoId,
    audioSeconds: round(audioSeconds),
    lyrics: withLyrics
      ? {
          hash: await fingerprint(textOf(song.lines)),
          lines: song.lines.map((line) => ({
            s: round(line.start),
            e: round(line.end),
            w: line.words.map((word) => [round(word.t), round(word.d), lengthOf(word.text)] as [number, number, number]),
            ...(line.ruby?.length ? { r: line.ruby.filter((span) => KANA.test(span.r)).map((span) => [span.s, span.e, span.r] as [number, number, string]) } : {}),
          })),
        }
      : null,
    notes: song.notes.map((note) => [round(note.t), round(note.d), note.p]),
    span: song.span ? { start: round(song.span.start), end: round(song.span.end) } : null,
  }
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 36_000
const isCount = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= most

/** A chart from somewhere else, checked piece by piece; null if anything about it is off. */
export function parseChart(value: unknown): SharedChart | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (raw.format !== 1 || typeof raw.videoId !== 'string' || !VIDEO_ID.test(raw.videoId) || !isTime(raw.audioSeconds)) return null

  if (!Array.isArray(raw.notes) || raw.notes.length > MOST_NOTES) return null
  const notes: SharedChart['notes'] = []
  for (const note of raw.notes) {
    if (!Array.isArray(note) || note.length !== 3 || !isTime(note[0]) || !isTime(note[1]) || !isCount(note[2], 127)) return null
    notes.push([note[0], note[1], note[2]])
  }

  let span: SharedChart['span'] = null
  if (raw.span != null) {
    const { start, end } = raw.span as Record<string, unknown>
    if (!isTime(start) || !isTime(end) || end <= start) return null
    span = { start, end }
  }

  let lyrics: SharedChart['lyrics'] = null
  if (raw.lyrics != null) {
    const given = raw.lyrics as Record<string, unknown>
    if (typeof given.hash !== 'string' || !/^[0-9a-f]{64}$/.test(given.hash) || !Array.isArray(given.lines) || given.lines.length > MOST_LINES) return null
    const lines: ChartLine[] = []
    for (const item of given.lines) {
      const line = item as Record<string, unknown>
      if (!line || !isTime(line.s) || !isTime(line.e) || !Array.isArray(line.w) || line.w.length === 0 || line.w.length > 400) return null
      const words: ChartLine['w'] = []
      for (const word of line.w) {
        if (!Array.isArray(word) || word.length !== 3 || !isTime(word[0]) || !isTime(word[1]) || !isCount(word[2], 400)) return null
        words.push([word[0], word[1], word[2]])
      }
      const readings: NonNullable<ChartLine['r']> = []
      if (line.r != null) {
        if (!Array.isArray(line.r) || line.r.length > 400) return null
        for (const reading of line.r) {
          if (!Array.isArray(reading) || reading.length !== 3 || !isCount(reading[0], 2000) || !isCount(reading[1], 2000) || reading[1] <= reading[0]) return null
          if (typeof reading[2] !== 'string' || !KANA.test(reading[2])) return null
          readings.push([reading[0], reading[1], reading[2]])
        }
      }
      lines.push({ s: line.s, e: line.e, w: words, ...(readings.length ? { r: readings } : {}) })
    }
    lyrics = { hash: given.hash, lines }
  }
  return { format: 1, videoId: raw.videoId, audioSeconds: raw.audioSeconds, lyrics, notes, span }
}

/** Why a chart was not used, for telling the user or the log. */
export type ChartMiss = 'length' | 'words'

/**
 * Lay a chart over a song.
 *
 * The notes and the span are taken as they are. The lyric timings are taken
 * only if the song's own words are the very words the chart was timed against;
 * otherwise the song keeps its lyrics as they were and gets the chart's notes.
 *
 * @returns the song with the chart applied, and whether its lyric timings could be used;
 *          or which check failed, if the chart is for a different recording
 */
export async function applyChart(chart: SharedChart, song: SongEdit, audioSeconds: number): Promise<{ song: SongEdit; lyrics: boolean } | { miss: ChartMiss }> {
  if (Math.abs(chart.audioSeconds - audioSeconds) > SAME_LENGTH) return { miss: 'length' }
  const notes: Note[] = chart.notes.map(([t, d, p]) => ({ t, d, p }))
  const timed = chart.lyrics ? await relyric(chart.lyrics, song.lines) : null
  if (chart.lyrics && !timed && notes.length === 0) return { miss: 'words' }
  return { song: { lines: timed ?? song.lines, notes: notes.length ? notes : song.notes, span: chart.span }, lyrics: timed != null }
}

/** The song's own words, cut and timed as the chart says; null unless they are exactly the chart's words. */
async function relyric(lyrics: NonNullable<SharedChart['lyrics']>, own: LyricLine[]): Promise<LyricLine[] | null> {
  if (own.length !== lyrics.lines.length || (await fingerprint(textOf(own))) !== lyrics.hash) return null
  const out: LyricLine[] = []
  for (let index = 0; index < own.length; index++) {
    const chars = Array.from(own[index].words.map((word) => word.text).join(''))
    const line = lyrics.lines[index]
    if (line.w.reduce((sum, word) => sum + word[2], 0) !== chars.length) return null
    let at = 0
    const words = line.w.map(([t, d, length]) => {
      const text = chars.slice(at, at + length).join('')
      at += length
      return { t, d, text }
    })
    const ruby = (line.r ?? []).filter(([s, e]) => e <= chars.length).map(([s, e, r]) => ({ s, e, r }))
    out.push({ start: line.s, end: line.e, words, ...(ruby.length ? { ruby } : {}) })
  }
  return out
}
