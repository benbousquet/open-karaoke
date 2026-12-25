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
