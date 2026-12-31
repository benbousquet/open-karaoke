import { describe, expect, it } from 'vitest'
import { addLine, deleteLines, deleteNotes, lineAt, mergeLines, moveLines, moveNotes, notesBetween, resizeNote, retimeLine, rewordLine, sameEdit, splitLine, spreadWords, trimLine, writeLine, type SongEdit } from './edit'
import type { LyricLine } from './types'

const line = (start: number, texts: string[], each = 0.5): LyricLine => ({ start, end: start + texts.length * each, words: texts.map((text, index) => ({ t: start + index * each, d: each, text })) })
const song = (): SongEdit => ({
  lines: [line(10, ['paper ', 'lanterns ', 'drift']), line(14, ['over ', 'the ', 'harbour ', 'wall'])],
  notes: [
    { t: 10, d: 0.4, p: 60 },
    { t: 11, d: 0.4, p: 62 },
    { t: 14, d: 0.8, p: 64 },
  ],
  span: null,
})
const textOf = (each: LyricLine) => each.words.map((word) => word.text).join('')

describe('lines', () => {
  it('moves a line with all its words, and leaves the original alone', () => {
    const before = song()
    const after = moveLines(before, [0], 0.3)
    expect(after.lines[0].start).toBeCloseTo(10.3)
    expect(after.lines[0].words.map((word) => word.t)).toEqual([10.3, 10.8, 11.3])
    expect(after.lines[1]).toBe(before.lines[1])
    expect(before.lines[0].start).toBe(10)
  })

  it('moves every line at once, never before the start of the recording', () => {
    expect(moveLines(song(), 'all', -2).lines.map((each) => each.start)).toEqual([8, 12])
    expect(moveLines(song(), 'all', -50).lines[0].start).toBe(0)
  })

  it('keeps lines in order when one is moved past another', () => {
    expect(moveLines(song(), [0], 10).lines.map(textOf)).toEqual(['over the harbour wall', 'paper lanterns drift'])
  })

  it('stretches a line from one end, the words keeping their places within it', () => {
    const after = trimLine(song(), 0, { end: 13 })
    expect(after.lines[0].start).toBe(10)
    expect(after.lines[0].words.map((word) => word.t)).toEqual([10, 11, 12])
    expect(trimLine(song(), 0, { start: 10.5 }).lines[0].end).toBe(11.5)
    // An end dragged past the start leaves the shortest line, not a negative one.
    const squashed = trimLine(song(), 0, { end: 5 }).lines[0]
    expect(squashed.end - squashed.start).toBeGreaterThan(0)
    expect(retimeLine(line(1, ['a']), 2, 2).end).toBeGreaterThan(2)
  })

  it('rewrites a line’s words over the same stretch of time, and drops furigana that belonged to the old ones', () => {
    const before = song()
    before.lines[0].ruby = [{ s: 0, e: 1, r: 'かみ' }]
    const after = rewordLine(before, 0, 'small paper  boats')
    expect(textOf(after.lines[0])).toBe('small paper boats')
    expect(after.lines[0].start).toBe(10)
    expect(after.lines[0].end).toBe(11.5)
    expect(after.lines[0].ruby).toBeUndefined()
    // Emptied, a line is deleted.
    expect(rewordLine(song(), 0, '  ').lines).toHaveLength(1)
  })

  it('changes a reading without disturbing the timing of the words', () => {
    const japanese: SongEdit = { lines: [line(10, ['今日', 'は', '海辺', 'へ'])], notes: [], span: null }
    const after = writeLine(japanese, 0, '今日(きょう)は{海辺}(うみ)へ')
    expect(after.lines[0].words).toEqual(japanese.lines[0].words)
    expect(after.lines[0].ruby).toEqual([
      { s: 0, e: 2, r: 'きょう' },
      { s: 3, e: 5, r: 'うみ' },
    ])
    // Taking the brackets out again takes the readings off.
    expect(writeLine(after, 0, '今日は海辺へ').lines[0].ruby).toBeUndefined()
  })

  it('takes new words and their readings together', () => {
    const japanese: SongEdit = { lines: [line(10, ['今日', 'は'])], notes: [], span: null }
    const after = writeLine(japanese, 0, '明日(あした)も')
    expect(textOf(after.lines[0])).toBe('明日も')
    expect(after.lines[0].ruby).toEqual([{ s: 0, e: 2, r: 'あした' }])
    expect(after.lines[0].start).toBe(10)
    expect(writeLine(japanese, 0, ' ').lines).toHaveLength(0)
  })

  it('shares text out by spaces, or by characters where there are none', () => {
    expect(spreadWords('one two', 0, 3).map((word) => [word.text, word.t, word.d])).toEqual([
      ['one ', 0, 1.5],
      ['two', 1.5, 1.5],
    ])
    expect(spreadWords('うみべ', 0, 3).map((word) => word.text)).toEqual(['う', 'み', 'べ'])
    expect(spreadWords('', 0, 3)).toEqual([])
  })

  it('cuts a line in two at a moment, and joins two back into one', () => {
    const cut = splitLine(song(), 1, 14.9)
    expect(cut.lines.map(textOf)).toEqual(['paper lanterns drift', 'over the', 'harbour wall'])
    expect(cut.lines[2].start).toBe(15)
    expect(textOf(mergeLines(cut, 1).lines[1])).toBe('over the harbour wall')
    expect(mergeLines(cut, 1).lines[1].end).toBe(16)
    // Nothing to cut before the first word or after the last.
    expect(splitLine(song(), 1, 13)).toEqual(song())
    expect(splitLine(song(), 1, 99)).toEqual(song())
  })

  it('adds and deletes lines', () => {
    const added = addLine(song(), 12, 13.5, 'under the stars')
    expect(added.lines.map((each) => each.start)).toEqual([10, 12, 14])
    expect(deleteLines(added, [1]).lines).toHaveLength(2)
    expect(addLine(song(), 12, 13, '  ')).toEqual(song())
  })

  it('finds the line at a moment', () => {
    expect(lineAt(song().lines, 9)).toBe(0)
    expect(lineAt(song().lines, 12)).toBe(1)
    expect(lineAt(song().lines, 99)).toBe(-1)
  })
})

describe('notes', () => {
  it('deletes notes', () => {
    expect(deleteNotes(song(), [0, 2]).notes).toEqual([{ t: 11, d: 0.4, p: 62 }])
  })
  it('moves notes in time and in pitch, within bounds', () => {
    const after = moveNotes(song(), [1], { seconds: 0.25, semitones: -12 })
    expect(after.notes[1]).toEqual({ t: 11.25, d: 0.4, p: 50 })
    expect(moveNotes(song(), [0], { seconds: -99, semitones: 200 }).notes[0]).toMatchObject({ t: 0, p: 127 })
  })
  it('resizes a note, never to nothing', () => {
    expect(resizeNote(song(), 2, 1.5).notes[2].d).toBe(1.5)
    expect(resizeNote(song(), 2, -1).notes[2].d).toBeGreaterThan(0)
  })
  it('finds the notes in a stretch of time', () => {
    expect(notesBetween(song().notes, 10.5, 14.5)).toEqual([1, 2])
  })
})

it('knows when nothing has changed', () => {
  expect(sameEdit(song(), song())).toBe(true)
  expect(sameEdit(song(), deleteNotes(song(), [0]))).toBe(false)
})
