import { describe, expect, it } from 'vitest'
import { PITCH_WINDOW_SAMPLES, planMix, planVoiceOnly, timelineIndex, voiceLagSeconds, type PlaySegment } from './coverMix'

const RATE = 48000

describe('timelineIndex', () => {
  const playing: PlaySegment[] = [{ at: 10, offset: 0, until: Infinity }]

  it('puts a block where the song was when it was captured', () => {
    expect(timelineIndex(playing, 10 * RATE, RATE)).toBe(0)
    expect(timelineIndex(playing, 12.5 * RATE, RATE)).toBe(2.5 * RATE)
  })
  it('lays blocks that follow each other end to end, to the sample', () => {
    const awkward: PlaySegment[] = [{ at: 3.0500001, offset: 41.3333333, until: Infinity }]
    const first = timelineIndex(awkward, 200_000, RATE)
    for (let block = 1; block < 50; block++) expect(timelineIndex(awkward, 200_000 + block * 128, RATE)).toBe(first + block * 128)
  })
  it('records nothing before the music starts or while it is paused', () => {
    const paused: PlaySegment[] = [{ at: 10, offset: 0, until: 20 }]
    expect(timelineIndex(paused, 9.5 * RATE, RATE)).toBe(-1)
    expect(timelineIndex(paused, 19.5 * RATE, RATE)).toBe(9.5 * RATE)
    expect(timelineIndex(paused, 20 * RATE, RATE)).toBe(-1)
    expect(timelineIndex([], 5 * RATE, RATE)).toBe(-1)
  })
  it('carries on from the same place after a pause', () => {
    const resumed: PlaySegment[] = [
      { at: 10, offset: 0, until: 20 },
      { at: 50, offset: 10, until: Infinity },
    ]
    expect(timelineIndex(resumed, 50 * RATE, RATE)).toBe(10 * RATE)
    expect(timelineIndex(resumed, 30 * RATE, RATE)).toBe(-1)
  })
  it('goes back over what was sung before when the song is moved back', () => {
    const wentBack: PlaySegment[] = [
      { at: 10, offset: 0, until: 70 },
      { at: 70.05, offset: 30, until: Infinity },
    ]
    expect(timelineIndex(wentBack, 75.05 * RATE, RATE)).toBe(35 * RATE)
    // The 50 ms between the two stretches belongs to neither.
    expect(timelineIndex(wentBack, 70.02 * RATE, RATE)).toBe(-1)
  })
})

describe('voiceLagSeconds', () => {
  it('adds the trip out to the trip back in', () => {
    expect(voiceLagSeconds({ micDelayMs: 80, outputLatencyMs: 20, sampleRate: RATE, learnedFromSinging: false })).toBeCloseTo(0.1)
  })
  it('takes off the pitch detector’s own lateness when the delay was learned from singing', () => {
    const lag = voiceLagSeconds({ micDelayMs: 80, outputLatencyMs: 20, sampleRate: RATE, learnedFromSinging: true })
    expect(lag).toBeCloseTo(0.1 - PITCH_WINDOW_SAMPLES / 2 / RATE)
  })
  it('is never negative', () => {
    expect(voiceLagSeconds({ micDelayMs: 10, outputLatencyMs: 0, sampleRate: RATE, learnedFromSinging: true })).toBe(0)
  })
})

describe('planMix', () => {
  it('moves the voice earlier by the lag, over the whole song', () => {
    expect(planMix({ songStart: 2, seconds: 178 }, 0.1, { seconds: 180 })).toEqual({ length: 180, musicFrom: 0, voiceAt: 1.9, voiceSkip: 0, fade: 0 })
  })
  it('starts the file where the song starts, not where the video does', () => {
    const plan = planMix({ songStart: 31, seconds: 209 }, 0.1, { seconds: 260, span: { start: 30, end: 240 } })
    expect(plan.musicFrom).toBe(30)
    expect(plan.voiceAt).toBeCloseTo(0.9)
    expect(plan.length).toBe(210)
  })
  it('leaves out voice from before the song began', () => {
    const plan = planMix({ songStart: 30, seconds: 100 }, 0.25, { seconds: 260, span: { start: 30, end: 240 } })
    expect(plan.voiceAt).toBe(0)
    expect(plan.voiceSkip).toBeCloseTo(0.25)
  })
  it('ends soon after the voice does when the singing stopped early, with a fade', () => {
    const plan = planMix({ songStart: 0, seconds: 60 }, 0, { seconds: 240 })
    expect(plan.length).toBe(64)
    expect(plan.fade).toBeGreaterThan(0)
  })
  it('never runs past the end of the music', () => {
    const plan = planMix({ songStart: 0, seconds: 500 }, 0, { seconds: 240, span: { start: 10, end: 900 } })
    expect(plan.length).toBe(230)
    expect(plan.fade).toBe(0)
  })
  it('keeps the voice alone exactly as it was recorded', () => {
    expect(planVoiceOnly({ seconds: 93.5 })).toEqual({ length: 93.5, musicFrom: 0, voiceAt: 0, voiceSkip: 0, fade: 0 })
  })
})
