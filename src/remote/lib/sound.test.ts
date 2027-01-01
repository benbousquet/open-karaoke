import { describe, expect, it } from 'vitest'
import { isLive, KEY_STEPS, keyDot, litBars, songPosition, stepsToOriginal } from './sound'

describe('the Sound screen', () => {
  it('has a song to act on while one is playing or paused', () => {
    expect(isLive({ phase: 'playing' })).toBe(true)
    expect(isLive({ phase: 'paused' })).toBe(true)
    expect(isLive({ phase: 'idle' })).toBe(false)
    expect(isLive({ phase: 'results' })).toBe(false)
  })

  it('lights a meter’s ten bars by the volume', () => {
    expect(litBars(0)).toBe(0)
    expect(litBars(0.34)).toBe(3)
    expect(litBars(1)).toBe(10)
    expect(litBars(undefined)).toBe(0)
  })

  it('shows the key on a scale of six steps either side of the original', () => {
    expect(KEY_STEPS).toHaveLength(13)
    expect(KEY_STEPS[0]).toBe(-6)
    expect(KEY_STEPS[6]).toBe(0)
    expect(KEY_STEPS[12]).toBe(6)
  })

  it('marks the key and the dots between it and the original', () => {
    const drawn = (key: number): string => KEY_STEPS.map((step) => (keyDot(step, key).on ? 'O' : keyDot(step, key).between ? '-' : '.')).join('')
    expect(drawn(0)).toBe('......O......')
    expect(drawn(3)).toBe('.......--O...')
    expect(drawn(-2)).toBe('....O-.......')
    expect(drawn(6)).toBe('.......-----O')
  })

  it('goes back to the original one semitone at a time', () => {
    expect(stepsToOriginal(0)).toEqual([])
    expect(stepsToOriginal(2)).toEqual(['keyDown', 'keyDown'])
    expect(stepsToOriginal(-3)).toEqual(['keyUp', 'keyUp', 'keyUp'])
  })
})

describe('where the song has got to', () => {
  const stage = { phase: 'playing' as const, time: 60, duration: 200 }

  it('counts on from the computer’s last report while playing', () => {
    expect(songPosition(stage, 0)).toBe(60)
    expect(songPosition(stage, 2.5)).toBe(62.5)
  })

  it('stands still while paused', () => {
    expect(songPosition({ ...stage, phase: 'paused' }, 30)).toBe(60)
  })

  it('never runs past the end or before the start', () => {
    expect(songPosition(stage, 500)).toBe(200)
    expect(songPosition({ ...stage, time: -4 }, 0)).toBe(0)
  })

  it('is zero when nothing is playing or the length is not known', () => {
    expect(songPosition({ ...stage, phase: 'idle' }, 5)).toBe(0)
    expect(songPosition({ ...stage, duration: 0 }, 5)).toBe(0)
  })
})
