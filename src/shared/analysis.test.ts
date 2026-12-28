import { describe, expect, it } from 'vitest'
import { PerformanceAnalyzer, VibratoDetector } from './analysis'
import { buildPages, pageAt } from './pages'
import { ScoreKeeper } from './scoring'
import type { Note } from './types'

const FPS = 60

function runDetector(pitchAt: (time: number) => number | null, seconds = 2): VibratoDetector {
  const detector = new VibratoDetector()
  for (let frame = 0; frame < seconds * FPS; frame++) detector.push(frame / FPS, 1 / FPS, pitchAt(frame / FPS))
  return detector
}

describe('VibratoDetector', () => {
  it('hears a 6 Hz wobble as vibrato', () => {
    const detector = runDetector((t) => 60 + 0.4 * Math.sin(2 * Math.PI * 6 * t))
    expect(detector.count).toBe(1)
    expect(detector.seconds).toBeGreaterThan(1.2)
  })

  it('ignores a steady note, a slide, and jitter', () => {
    expect(runDetector(() => 60).count).toBe(0)
    expect(runDetector((t) => 60 + 2 * t).count).toBe(0)
    let seed = 3
    const jitter = () => {
      seed = (seed * 16807) % 2147483647
      return (seed / 2147483647 - 0.5) * 0.5
    }
    expect(runDetector(() => 60 + jitter()).count).toBe(0)
  })

  it('counts separate vibratos separately', () => {
    const detector = runDetector((t) => (t > 1.2 && t < 1.8 ? null : 60 + 0.4 * Math.sin(2 * Math.PI * 6 * t)), 3)
    expect(detector.count).toBe(2)
  })
})

describe('buildPages', () => {
  const notes: Note[] = [
    { t: 1, d: 1, p: 60 },
    { t: 3, d: 2, p: 62 },
    { t: 7.5, d: 2, p: 64 }, // would run past the first page's edge at 8.5
    { t: 30, d: 1, p: 65 },
  ]

  it('never splits a note across pages', () => {
    const pages = buildPages(notes)
    expect(pages.map((page) => [page.first, page.last])).toEqual([
      [0, 1],
      [2, 2],
      [3, 3],
    ])
    expect(pages[0]).toMatchObject({ start: 0.5, end: 8.5, lastNoteEnd: 5 })
  })

  it('shows the upcoming page once the current one has finished', () => {
    const pages = buildPages(notes)
    expect(pageAt(pages, 0)).toBe(0)
    expect(pageAt(pages, 4.9)).toBe(0)
    expect(pageAt(pages, 6)).toBe(1)
    expect(pageAt(pages, 15)).toBe(2)
    expect(pageAt(pages, 99)).toBe(2)
  })
  describe('with lyrics', () => {
    /** Notes half a second long, one starting at each of `times`. */
    const sung = (times: number[]): Note[] => times.map((t) => ({ t, d: 0.5, p: 60 }))
    const line = (start: number) => ({ start })
    const notesOf = (pages: ReturnType<typeof buildPages>) => pages.map((page) => [page.first, page.last])
    const length = (page: { start: number; end: number }) => page.end - page.start

    it('turns the page between two lines, never inside one', () => {
      // By time alone the page would turn at 8.5, in the middle of the second line.
      const melody = sung([1, 2, 3, 6, 7, 8, 9, 13, 14, 15, 16, 17, 18, 19, 20, 21])
      expect(notesOf(buildPages(melody))[0]).toEqual([0, 5])
      const pages = buildPages(melody, [line(0.9), line(5.9), line(12.9)])
      expect(notesOf(pages)).toEqual([
        [0, 6],
        [7, 15],
      ])
    })

    it('puts as many whole lines on a page as fit', () => {
      const pages = buildPages(sung([1, 2, 4, 5, 7, 7.9, 10, 11]), [line(1), line(4), line(7), line(10)])
      expect(notesOf(pages)).toEqual([
        [0, 5],
        [6, 7],
      ])
    })

    it('squeezes a page a little to bring in a second line, so the page turns half as often', () => {
      // Each line lasts four seconds and a half; two with the gap between them come to ten.
      const melody = sung([1, 2, 3, 4, 5, 6.5, 7.5, 8.5, 9.5, 10.5, 13, 14, 15, 16, 17, 18.5, 19.5, 20.5, 21.5, 22.5])
      const pages = buildPages(melody, [line(1), line(6.5), line(13), line(18.5)])
      expect(notesOf(pages)).toEqual([
        [0, 9],
        [10, 19],
      ])
      expect(length(pages[0])).toBeGreaterThan(8)
      expect(length(pages[0])).toBeLessThanOrEqual(12.5)
    })

    it('does not squeeze for a third line, nor to reach a line after a long silence', () => {
      // Two lines fit as they are; the third would need squeezing: it waits for the next page.
      const three = buildPages(sung([1, 2, 3, 4.5, 5.5, 6.5, 8.6, 9.5, 10.5]), [line(1), line(4.5), line(8.6)])
      expect(notesOf(three)).toEqual([
        [0, 5],
        [6, 8],
      ])
      // The second line would fit in twelve seconds, but nine of them would be silence.
      const apart = buildPages(sung([1, 2, 11, 12]), [line(1), line(11)])
      expect(notesOf(apart)).toEqual([
        [0, 1],
        [2, 3],
      ])
    })

    it('spreads a page’s bars across its width, but never blows up a couple of notes', () => {
      const pages = buildPages(sung([1, 2, 3, 4, 5, 6, 20, 21]), [line(1), line(20)])
      // Five and a half seconds of singing with a little room either side, not a full eight.
      expect(length(pages[0])).toBeCloseTo(6.5)
      // Two short notes are not stretched to fill a page: it still shows six seconds.
      expect(length(pages[1])).toBe(6)
      for (const page of pages) expect(page.lastNoteEnd).toBeLessThan(page.end)
    })

    it('squeezes a page to keep one long line together', () => {
      const melody = sung([1, 3, 5, 7, 9, 11, 30])
      const pages = buildPages(melody, [line(1), line(30)])
      expect(notesOf(pages)).toEqual([
        [0, 5],
        [6, 6],
      ])
      expect(pages[0].end).toBeGreaterThan(11.5)
      expect(length(pages[0])).toBeLessThanOrEqual(14)
    })

    it('cuts a line by time only when it is longer than any page', () => {
      const melody = sung(Array.from({ length: 30 }, (_unused, index) => 1 + index))
      const pages = buildPages(melody, [line(1)])
      expect(pages.length).toBeGreaterThan(2)
      expect(pages.flatMap((page) => Array.from({ length: page.last - page.first + 1 }, (_unused, index) => page.first + index))).toEqual(melody.map((_note, index) => index))
      // Full pages, until what is left is short enough to squeeze onto one.
      expect(length(pages[0])).toBe(8)
      for (const page of pages) expect(length(page)).toBeLessThanOrEqual(14.5)
    })

    it('keeps an ad-lib long after a line off that line’s page', () => {
      // Two seconds and more after the line's last note is not part of the line...
      expect(notesOf(buildPages(sung([1, 2, 3, 6.5]), [line(1), line(30)]))).toEqual([[0, 3]])
      // ...so when it comes too late to share the page, it gets its own.
      expect(notesOf(buildPages(sung([1, 2, 3, 12]), [line(1), line(30)]))).toEqual([
        [0, 2],
        [3, 3],
      ])
    })

    it('gives every note to exactly one page, in order', () => {
      const melody = sung([0.2, 1, 2, 3, 4.5, 6, 7, 8.2, 9, 15, 16, 16.6, 17.4, 18.3, 19, 25])
      const pages = buildPages(melody, [line(1), line(4.4), line(8), line(15), line(17.3)])
      expect(pages[0].first).toBe(0)
      expect(pages.at(-1)!.last).toBe(melody.length - 1)
      pages.forEach((page, index) => index > 0 && expect(page.first).toBe(pages[index - 1].last + 1))
    })
  })
})

describe('PerformanceAnalyzer', () => {
  const notes: Note[] = [
    { t: 1, d: 2, p: 60 },
    { t: 4, d: 0.5, p: 62 },
    { t: 5, d: 0.5, p: 64 },
  ]

  function perform(pitchAt: (time: number) => number | null) {
    const keeper = new ScoreKeeper(notes)
    const analyzer = new PerformanceAnalyzer(notes, keeper)
    for (let frame = 0; frame < 7 * FPS; frame++) {
      const time = frame / FPS
      const sung = pitchAt(time)
      const credit = keeper.update(time, 1 / FPS, sung)
      analyzer.update(time, 1 / FPS, sung, keeper.noteAt(time), credit)
    }
    return analyzer
  }

  it('reports a clean, punctual performance as such', () => {
    const analyzer = perform((t) => (t < 3.5 ? 60 : t < 4.75 ? 62 : 64))
    const report = analyzer.report()
    expect(report.pitch).toBeGreaterThan(98)
    expect(report.stability).toBeGreaterThan(98)
    expect(report.timing).toBeGreaterThan(90)
    expect(report).toMatchObject({ longTonesHeld: 1, longTonesTotal: 1, vibratoCount: 0 })
    expect(report.sections).toHaveLength(1)
    expect(analyzer.combo).toBe(3)
  })

  it('notices late entries and vibrato on the long note', () => {
    const report = perform((t) => {
      if (t < 1.3) return null // comes in 0.3 s late
      if (t < 3.5) return 60 + 0.3 * Math.sin(2 * Math.PI * 6 * t)
      return t < 4.75 ? 62 : 64
    }).report()
    expect(report.timing).toBeLessThan(80)
    expect(report.vibratoCount).toBeGreaterThanOrEqual(1)
    expect(report.vibrato).toBeGreaterThan(90)
  })

  it('has nothing to say about silence', () => {
    const analyzer = perform(() => null)
    expect(analyzer.report()).toMatchObject({ pitch: 0, stability: null, timing: null, longTone: 0, longTonesHeld: 0 })
    expect(analyzer.combo).toBe(0)
  })
})
