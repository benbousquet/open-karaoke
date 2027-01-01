import { describe, expect, it } from 'vitest'
import { atTheDoor, doorScreen, keepsListening, standingOf } from './door'

describe('the waiting room, on a phone', () => {
  it('reads where it stands from what the computer says', () => {
    expect(standingOf('{"standing":"waiting"}')).toBe('waiting')
    expect(standingOf('{"standing":"slow down"}')).toBe('slow down')
    expect(standingOf('{"standing":"admin"}')).toBeNull()
    expect(standingOf('nonsense')).toBeNull()
  })

  it('shows the waiting screen while waiting, and why it is outside otherwise', () => {
    expect(doorScreen(null)).toBeNull()
    expect(doorScreen('in')).toBeNull()
    expect(doorScreen('waiting')).toEqual({ words: 'doorWaiting', again: false })
    expect(doorScreen('away')).toEqual({ words: 'doorAway', again: true })
    expect(doorScreen('slow down')).toEqual({ words: 'doorSlow', again: false })
  })

  it('stops asking once it has been turned away, until the person asks again', () => {
    expect(keepsListening('waiting')).toBe(true)
    expect(keepsListening('in')).toBe(true)
    expect(keepsListening('away')).toBe(false)
    expect(keepsListening('slow down')).toBe(false)
    expect(keepsListening('blocked')).toBe(false)
  })

  it('takes only well-formed requests as people at the door', () => {
    expect(atTheDoor([{ key: 'k1', name: 'Mika' }, { key: '../x', name: 'Bad' }, { name: 'No key' }, null])).toEqual([{ key: 'k1', name: 'Mika' }])
    expect(atTheDoor(undefined)).toEqual([])
  })
})
