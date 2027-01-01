import { describe, expect, it } from 'vitest'
import { ASK_WINDOW_MS, LAPSE_MS, MOST_PER_SOURCE, MOST_WAITING, WaitingRoom } from './waitingRoom'

const room = (ask = true) => {
  const made = new WaitingRoom()
  made.setAsk(ask)
  return made
}

describe('the waiting room', () => {
  it('lets everyone in when it is off', () => {
    const open = room(false)
    expect(open.standing('a', 0)).toBe('in')
    expect(open.knock('a', 'Mika', 0)).toEqual({ standing: 'in', added: false })
    expect(open.door(0)).toEqual([])
  })

  it('makes a phone wait until someone lets it in', () => {
    const party = room()
    expect(party.standing('a', 0)).toBe('away')
    expect(party.knock('a', 'Mika', 0)).toEqual({ standing: 'waiting', added: true })
    expect(party.standing('a', 1)).toBe('waiting')
    const [knock] = party.door(1)
    expect(knock.name).toBe('Mika')
    // Whoever answers is told a name for the request, never the phone's own id.
    expect(JSON.stringify(party.door(1))).not.toContain('"a"')
    expect(party.answer(knock.key, true, 2)).toBe('a')
    expect(party.standing('a', 3)).toBe('in')
    expect(party.door(3)).toEqual([])
    // A reload or a dropped connection does not ask again.
    expect(party.knock('a', 'Mika', 4)).toEqual({ standing: 'in', added: false })
  })

  it('turns a phone away, and it may ask again', () => {
    const party = room()
    party.knock('a', 'Mika', 0)
    expect(party.answer(party.door(0)[0].key, false, 1)).toBe('a')
    expect(party.standing('a', 2)).toBe('away')
    expect(party.knock('a', 'Mika', 3).standing).toBe('waiting')
  })

  it('keeps one request per phone, with its latest name', () => {
    const party = room()
    party.knock('a', '', 0)
    expect(party.knock('a', 'Mika', 1)).toEqual({ standing: 'waiting', added: false })
    party.rename('a', 'Mika K')
    expect(party.door(2).map((knock) => knock.name)).toEqual(['Mika K'])
  })

  it('lets everyone at the door in at once', () => {
    const party = room()
    party.knock('a', 'A', 0)
    party.knock('b', 'B', 1)
    expect(party.letEveryoneIn(2).sort()).toEqual(['a', 'b'])
    expect(party.standing('a', 3)).toBe('in')
    expect(party.standing('b', 3)).toBe('in')
    expect(party.door(3)).toEqual([])
  })

  it('lets a request lapse when nobody answers', () => {
    const party = room()
    party.knock('a', 'A', 0)
    expect(party.lapse(LAPSE_MS - 1)).toEqual([])
    expect(party.lapse(LAPSE_MS)).toEqual(['a'])
    expect(party.standing('a', LAPSE_MS + 1)).toBe('away')
    // An answer to a request that has lapsed answers nothing.
    party.knock('b', 'B', 0)
    const { key } = party.door(0)[0]
    expect(party.answer(key, true, LAPSE_MS + 1)).toBeNull()
    expect(party.standing('b', LAPSE_MS + 2)).toBe('away')
  })

  it('stops a phone asking over and over', () => {
    const party = room()
    for (let ask = 0; ask < 3; ask++) {
      expect(party.knock('a', 'A', ask * 1000).standing).toBe('waiting')
      party.answer(party.door(ask * 1000)[0].key, false, ask * 1000 + 1)
    }
    expect(party.standing('a', 5000)).toBe('slow down')
    expect(party.knock('a', 'A', 5000)).toEqual({ standing: 'slow down', added: false })
    expect(party.door(5000)).toEqual([])
    // After a while it may ask again.
    expect(party.knock('a', 'A', ASK_WINDOW_MS + 3000).standing).toBe('waiting')
  })

  it('does not let the door be flooded by many phones either', () => {
    const party = room()
    for (let phone = 0; phone < MOST_WAITING; phone++) expect(party.knock(`p${phone}`, '', 0).added).toBe(true)
    expect(party.knock('one-more', '', 0)).toEqual({ standing: 'slow down', added: false })
    expect(party.door(0)).toHaveLength(MOST_WAITING)
  })

  it('puts a removed phone back outside, where it may ask again', () => {
    const party = room()
    party.knock('a', 'A', 0)
    party.answer(party.door(0)[0].key, true, 1)
    party.remove('a')
    expect(party.standing('a', 2)).toBe('away')
    expect(party.knock('a', 'A', 3).standing).toBe('waiting')
  })

  it('keeps a blocked phone out, whether or not phones have to ask', () => {
    const party = room()
    party.knock('a', 'A', 0)
    party.block('a')
    expect(party.standing('a', 1)).toBe('blocked')
    expect(party.knock('a', 'A', 2)).toEqual({ standing: 'blocked', added: false })
    expect(party.door(2)).toEqual([])
    expect(party.isBlocked('a')).toBe(true)
    party.setAsk(false)
    expect(party.standing('a', 3)).toBe('blocked')
    expect(party.standing('b', 3)).toBe('in')
  })

  it('leaves everyone already at the party in when it is switched on, and clears the door when switched off', () => {
    const party = room(false)
    party.block('c')
    party.setAsk(true, ['a', 'b', 'c'])
    expect(party.standing('a', 0)).toBe('in')
    expect(party.standing('c', 0)).toBe('blocked')
    expect(party.standing('newcomer', 0)).toBe('away')
    party.knock('newcomer', 'N', 1)
    party.setAsk(false)
    expect(party.door(2)).toEqual([])
    expect(party.standing('newcomer', 2)).toBe('in')
    // Switched on again: the newcomer was never let in, so it has to ask.
    party.setAsk(true)
    expect(party.standing('newcomer', 3)).toBe('away')
    expect(party.standing('a', 3)).toBe('in')
  })

  it('takes only a few requests at a time from one place, however many phones it says it is', () => {
    const party = room()
    for (let phone = 0; phone < MOST_PER_SOURCE; phone++) expect(party.knock(`fake${phone}`, '', 0, '192.0.2.7').added).toBe(true)
    expect(party.knock('one-more', '', 0, '192.0.2.7')).toEqual({ standing: 'slow down', added: false })
    // Someone somewhere else is not held up by it.
    expect(party.knock('real', 'Mika', 0, '192.0.2.8').added).toBe(true)
    // Phones whose origin cannot be told apart (the internet link) share only the overall limit.
    for (let phone = 0; phone < MOST_PER_SOURCE + 2; phone++) expect(party.knock(`far${phone}`, '', 0).added).toBe(true)
  })

  it('drops the request of a phone that went away, without holding it against the phone', () => {
    const party = room()
    for (let visit = 0; visit < 6; visit++) {
      expect(party.knock('a', 'A', visit * 1000).standing).toBe('waiting')
      expect(party.leave('a')).toBe(true)
      expect(party.door(visit * 1000)).toEqual([])
    }
    expect(party.leave('a')).toBe(false)
    expect(party.standing('a', 7000)).toBe('away')
  })
})
