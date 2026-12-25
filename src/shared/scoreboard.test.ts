import { describe, expect, it } from 'vitest'
import { recordScore, type ScoreEntry, type SongScores } from './scoreboard'

const run = (singer: string, score: number, at = '2026-12-24T20:00:00.000Z'): ScoreEntry => ({ singer, score, at, key: 0 })

function play(...runs: ScoreEntry[]) {
  let scores: SongScores | undefined
  let standing
  for (const entry of runs) ({ scores, standing } = recordScore(scores, entry))
  return { scores: scores!, standing: standing! }
}

describe('recordScore', () => {
  it('makes the first score on a song the record', () => {
    const { scores, standing } = play(run('Mika', 71.5))
    expect(standing).toMatchObject({ place: 1, singers: 1, first: true, record: true, personalBest: true, previousOwn: null, previousTop: null })
    expect(scores).toMatchObject({ plays: 1, best: [{ singer: 'Mika', score: 71.5 }] })
  })

  it('ranks a lower score below the record without taking it', () => {
    const { standing } = play(run('Mika', 80), run('Ren', 62))
    expect(standing).toMatchObject({ place: 2, singers: 2, first: false, record: false, personalBest: true })
    expect(standing.previousTop?.singer).toBe('Mika')
  })

  it('gives the record to whoever beats the top score', () => {
    const { standing } = play(run('Mika', 80), run('Ren', 62), run('Ren', 91.2))
    expect(standing).toMatchObject({ place: 1, record: true, personalBest: true, previousOwn: 62 })
    expect(standing.board.map((entry) => entry.singer)).toEqual(['Ren', 'Mika'])
  })

  it('keeps one line per singer, holding their best', () => {
    const { scores, standing } = play(run('Mika', 80), run('mika ', 55))
    expect(standing).toMatchObject({ place: 1, record: false, personalBest: false, previousOwn: 80 })
    expect(scores.best).toHaveLength(1)
    expect(scores.best[0].score).toBe(80)
    expect(scores.plays).toBe(2)
    expect(scores.recent.map((entry) => entry.score)).toEqual([55, 80])
  })

  it('does not hand over the record for a tie', () => {
    const { standing } = play(run('Mika', 80, '2026-12-24T20:00:00.000Z'), run('Ren', 80, '2026-12-24T21:00:00.000Z'))
    expect(standing).toMatchObject({ place: 2, record: false })
  })

  it('rounds to three decimals and keeps scores inside 0 to 100', () => {
    expect(play(run('Mika', 88.123456)).standing.entry.score).toBe(88.123)
    expect(play(run('Mika', 140)).standing.entry.score).toBe(100)
  })
})
