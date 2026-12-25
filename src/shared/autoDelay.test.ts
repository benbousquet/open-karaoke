import { describe, expect, it } from 'vitest'
import { DelayFinder, MAX_PHONE_DELAY_MS, nextDelay } from './autoDelay'
import type { Note } from './types'

/** Forty half-second notes with short breaths between them, stepping around a scale. */
const notes: Note[] = Array.from({ length: 40 }, (_, index) => ({ t: 1 + index * 0.6, d: 0.5, p: 60 + [0, 2, 4, 5, 7, 4, 2][index % 7] }))

/** A singer who is on every note, heard `lateMs` after the music. */
function sing(lateMs: number, wrong = false): DelayFinder {
  const finder = new DelayFinder()
  for (let time = 0; time < 26; time += 1 / 60) {
    const sungAt = time - lateMs / 1000
    const note = notes.find((candidate) => sungAt >= candidate.t && sungAt < candidate.t + candidate.d)
    if (note) finder.push(time, wrong ? note.p + 5 : note.p, 1 / 60)
  }
  return finder
}

describe('DelayFinder', () => {
  it('finds how late the voice arrives', () => {
    for (const late of [0, 80, 150, 260, 400]) {
      const found = sing(late).find(notes)
      expect(found).not.toBeNull()
      expect(Math.abs(found!.delayMs - late)).toBeLessThanOrEqual(10)
      expect(found!.share).toBeGreaterThan(0.95)
    }
  })

  it('gives the same answer whatever rate the readings come at', () => {
    const slow = new DelayFinder()
    for (let time = 0; time < 26; time += 1 / 24) {
      const sungAt = time - 0.15
      const note = notes.find((candidate) => sungAt >= candidate.t && sungAt < candidate.t + candidate.d)
      if (note) slow.push(time, note.p, 1 / 24)
    }
    expect(Math.abs(slow.find(notes)!.delayMs - 150)).toBeLessThanOrEqual(20)
  })

  it('looks further for a phone, whose pitch arrives later', () => {
    const phone = new DelayFinder(MAX_PHONE_DELAY_MS)
    for (let time = 0; time < 30; time += 1 / 60) {
      const sungAt = time - 0.64
      const note = notes.find((candidate) => sungAt >= candidate.t && sungAt < candidate.t + candidate.d)
      if (note) phone.push(time, note.p, 1 / 60)
    }
    expect(Math.abs(phone.find(notes)!.delayMs - 640)).toBeLessThanOrEqual(10)
    expect(nextDelay(720, 800, MAX_PHONE_DELAY_MS)).toBe(770)
  })

  it('says nothing after too little singing', () => {
    const finder = new DelayFinder()
    for (let time = 1; time < 4; time += 1 / 60) finder.push(time, 60, 1 / 60)
    expect(finder.find(notes)).toBeNull()
  })

  it('says nothing when the singer was not following the notes', () => {
    expect(sing(120, true).find(notes)).toBeNull()
  })

  it('says nothing when the song has one long note and so no timing in it', () => {
    const drone: Note[] = [{ t: 0, d: 60, p: 60 }]
    const finder = new DelayFinder()
    for (let time = 2; time < 30; time += 1 / 60) finder.push(time, 60, 1 / 60)
    expect(finder.find(drone)).toBeNull()
  })
})

describe('nextDelay', () => {
  it('leaves a setting that already agrees alone', () => {
    expect(nextDelay(120, 128)).toBe(120)
  })
  it('moves part of the way, in steps of 5 ms', () => {
    expect(nextDelay(80, 180)).toBe(140)
  })
  it('never moves more than 80 ms after one song', () => {
    expect(nextDelay(80, 480)).toBe(160)
    expect(nextDelay(400, 0)).toBe(320)
  })
})
