import { describe, expect, it } from 'vitest'
import { DrawnScore, feedNotes, fromFeed, fromFeedViewer, inParts, Joiner, packEvent, PartyClock, playoutClock, settle, STAGE_PART, unpackEvent, Waiting, CLOCK_JUMP_MS, NTP_EPOCH_MS, type FeedFrame, type FeedSong, type FeedState } from './stageFeed'

const song: FeedSong = {
  t: 'song',
  title: 'A song',
  artist: 'Someone',
  singer: 'Ben',
  notes: [
    [1, 0.5, 60],
    [2, 1, 62],
  ],
  lines: [{ start: 1, end: 3, words: [{ t: 1, d: 0.5, text: '歌' }], ruby: [{ s: 0, e: 1, r: 'うた' }] }],
}
const state: FeedState = { t: 'state', at: 1000, key: 2, mode: 'easy', start: 0, length: 180, shares: [100, 40], events: [[0, 1.2, 0]], lead: 12, lag: 45 }
const frame: FeedFrame = { t: 'f', at: 1016, time: 1.25, on: true, v: [60.2, null], c: [1, -1], n: 0, s: 50, vib: false, combo: 3, level: 40 }

describe('messages in parts', () => {
  it('leaves a short message whole', () => {
    expect(inParts('{"t":"end"}')).toEqual(['{"t":"end"}'])
  })

  it('splits a long one and puts it back together', () => {
    const long = JSON.stringify({ ...song, lines: Array.from({ length: 400 }, () => song.lines[0]) })
    const parts = inParts(long)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.length <= STAGE_PART + 12)).toBe(true)
    const joiner = new Joiner()
    const answers = parts.map((part) => joiner.take(part))
    expect(answers.slice(0, -1).every((answer) => answer === null)).toBe(true)
    expect(answers[answers.length - 1]).toBe(long)
  })

  it('starts again after parts that do not follow on', () => {
    const joiner = new Joiner()
    expect(joiner.take('#0/3#abc')).toBeNull()
    expect(joiner.take('#2/3#ghi')).toBeNull()
    expect(joiner.take('#0/2#ab')).toBeNull()
    expect(joiner.take('#1/2#cd')).toBe('abcd')
    expect(joiner.take(12)).toBeNull()
    expect(joiner.take('#0/999#x')).toBeNull()
  })
})

describe('what a viewer accepts from the host', () => {
  it('takes each kind of message as sent', () => {
    expect(fromFeed(JSON.stringify(song))).toEqual(song)
    expect(fromFeed(JSON.stringify(state))).toEqual(state)
    expect(fromFeed(JSON.stringify(frame))).toEqual(frame)
    expect(fromFeed(JSON.stringify({ ...frame, e: [[4, 2.5, 1]] }))).toEqual({ ...frame, e: [[4, 2.5, 1]] })
    expect(fromFeed('{"t":"result","at":5,"score":87.5,"notesHit":3,"notesTotal":4}')).toEqual({ t: 'result', at: 5, score: 87.5, notesHit: 3, notesTotal: 4 })
    expect(fromFeed('{"t":"result","at":5,"score":null,"notesHit":0,"notesTotal":0}')?.t).toBe('result')
    expect(fromFeed('{"t":"end","at":9}')).toEqual({ t: 'end', at: 9 })
    expect(fromFeed('{"t":"pong","c":1,"h":2}')).toEqual({ t: 'pong', c: 1, h: 2 })
    expect(fromFeed('{"t":"lag","ms":48}')).toEqual({ t: 'lag', ms: 48 })
    expect(fromFeed('{"t":"lag","ms":-3}')).toBeNull()
    expect(fromFeed(JSON.stringify({ ...state, lag: null }))).toEqual({ ...state, lag: null })
    expect(fromFeed(JSON.stringify({ ...state, lag: 'soon' }))).toEqual({ ...state, lag: null })
  })

  it('refuses anything out of shape', () => {
    expect(fromFeed('not json')).toBeNull()
    expect(fromFeed('[]')).toBeNull()
    expect(fromFeed('{"t":"other"}')).toBeNull()
    expect(fromFeed(JSON.stringify({ ...frame, v: [60], c: [1, 1] }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...frame, time: 'soon' }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...frame, v: [900, null] }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...frame, e: [[99, 1, 0]] }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...state, mode: 'cheat' }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...state, shares: [101] }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...song, notes: [[1, 2]] }))).toBeNull()
    expect(fromFeed(JSON.stringify({ ...song, lines: [{ start: 0, end: 1, words: [{ t: 0, d: 1, text: 5 }] }] }))).toBeNull()
  })

  it('keeps words as text and cuts long names short', () => {
    const named = fromFeed(JSON.stringify({ ...song, title: 'x'.repeat(500), singer: '<b>me</b>' }))
    expect(named?.t === 'song' && named.title.length).toBe(200)
    expect(named?.t === 'song' && named.singer).toBe('<b>me</b>')
  })

  it('takes a ping from a viewer and nothing else', () => {
    expect(fromFeedViewer('{"t":"ping","c":12.5}')).toEqual({ t: 'ping', c: 12.5 })
    expect(fromFeedViewer('{"t":"ping"}')).toBeNull()
    expect(fromFeedViewer('{"t":"song"}')).toBeNull()
    expect(fromFeedViewer('x'.repeat(100))).toBeNull()
  })
})

describe('the score and the notes as a viewer holds them', () => {
  it('moves the notes to the key being sung', () => {
    expect(feedNotes(song, 2)).toEqual([
      { t: 1, d: 0.5, p: 62 },
      { t: 2, d: 1, p: 64 },
    ])
  })

  it('is told each note share', () => {
    const score = new DrawnScore()
    score.reset(state.shares, 'hard')
    expect(score.mode).toBe('hard')
    expect(score.share(0)).toBe(1)
    score.set(1, 75)
    expect(score.share(1)).toBe(0.75)
    score.set(7, 50)
    expect(score.share(7)).toBe(0)
    score.reset([0, 0], 'off')
    expect(score.mode).toBe('easy')
  })

  it('carries a technique as numbers and back', () => {
    const event = { kind: 'scoop' as const, time: 12.3456, note: 4 }
    expect(unpackEvent(packEvent(event))).toEqual({ kind: 'scoop', time: 12.346, note: 4 })
  })
})

describe('which moment of the host is being heard', () => {
  it('knows nothing until something is measured', () => {
    const clock = new PartyClock()
    expect(clock.hearing(1000)).toBeNull()
    expect(clock.delay).toBeNull()
    expect(clock.isExact).toBe(false)
  })

  it('follows what the browser says is being heard, whatever the two clocks read', () => {
    const clock = new PartyClock()
    // The host's clock reads 50 000 more than this one, and sound takes 120 ms.
    for (let local = 0; local < 2000; local += 500) clock.heard(local, local + 50_000 - 120)
    expect(clock.isExact).toBe(true)
    expect(clock.hearing(2000)).toBe(2000 + 50_000 - 120)
    // How late that is cannot be said until the two clocks have been compared.
    expect(clock.delay).toBeNull()
    clock.ponged(2000, 2040, 52_020)
    expect(clock.delay).toBe(120)
  })

  it('makes do with the round trip and the buffer where the browser says nothing', () => {
    const clock = new PartyClock()
    clock.ponged(1000, 1060, 51_030)
    expect(clock.hearing(1100)).toBeNull()
    clock.lagging(90)
    expect(clock.hearing(1100)).toBe(1100 + 50_000 - 90)
    expect(clock.delay).toBe(90)
  })

  it('trusts the quickest answer about the clocks most', () => {
    const clock = new PartyClock()
    clock.lagging(0)
    clock.ponged(0, 400, 50_350) // held up on the way back
    clock.ponged(1000, 1020, 51_010)
    clock.ponged(2000, 2300, 52_000) // slower: ignored
    expect(clock.delay).toBe(0)
    expect(clock.hearing(3000)).toBe(53_000)
  })

  it('ignores one stray reading', () => {
    const clock = new PartyClock()
    for (const shift of [100, 101, 99, 900, 100]) clock.heard(0, shift)
    expect(clock.hearing(0)).toBe(100)
  })

  it('eases towards a small change and jumps to a large one', () => {
    expect(settle(100, 110, 0.1)).toBeCloseTo(101.5)
    expect(settle(100, 110, 5)).toBe(110)
    expect(settle(100, 100 + CLOCK_JUMP_MS, 0.016)).toBe(100 + CLOCK_JUMP_MS)
    const clock = new PartyClock(1)
    clock.heard(0, 100)
    expect(clock.hearing(0)).toBe(100)
    clock.heard(0, 130)
    const eased = clock.hearing(16)! - 16
    expect(eased).toBeGreaterThan(100)
    expect(eased).toBeLessThan(130)
  })

  it('forgets the sound but not the clocks when the link is made again', () => {
    const clock = new PartyClock()
    clock.ponged(0, 20, 50_010)
    clock.heard(0, 49_900)
    clock.restart()
    expect(clock.hearing(0)).toBeNull()
    clock.lagging(60)
    expect(clock.delay).toBe(60)
  })

  it('reads a playout time counted from 1900 or from 1970', () => {
    expect(playoutClock(NTP_EPOCH_MS + 1_800_000_000_000)).toBe(1_800_000_000_000)
    expect(playoutClock(1_800_000_000_000)).toBe(1_800_000_000_000)
  })
})

describe('readings waiting for their moment', () => {
  it('hands over what is due, in order, and keeps the rest', () => {
    const waiting = new Waiting<{ at: number }>()
    for (const at of [10, 20, 30, 40]) waiting.add({ at })
    expect(waiting.due(5)).toEqual([])
    expect(waiting.due(25)).toEqual([{ at: 10 }, { at: 20 }])
    expect(waiting.size).toBe(2)
    expect(waiting.due(Infinity)).toEqual([{ at: 30 }, { at: 40 }])
  })

  it('lets the oldest go when far too many wait', () => {
    const waiting = new Waiting<{ at: number }>(3)
    for (const at of [1, 2, 3, 4, 5]) waiting.add({ at })
    expect(waiting.due(Infinity)).toEqual([{ at: 3 }, { at: 4 }, { at: 5 }])
  })
})
