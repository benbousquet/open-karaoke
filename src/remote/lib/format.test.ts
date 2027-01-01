import { describe, expect, it } from 'vitest'
import { badgeHue, badgeLetter, clock, signed } from './format'

describe('clock', () => {
  it('writes seconds as minutes and seconds', () => {
    expect(clock(187)).toBe('3:07')
    expect(clock(59.6)).toBe('1:00')
    expect(clock(5)).toBe('0:05')
  })

  it('writes nothing for zero or an unknown length', () => {
    expect(clock(0)).toBe('')
    expect(clock(null)).toBe('')
    expect(clock(undefined)).toBe('')
  })
})

describe('signed', () => {
  it('puts a plus on a raised key only', () => {
    expect(signed(2)).toBe('+2')
    expect(signed(-3)).toBe('-3')
    expect(signed(0)).toBe('0')
  })
})

describe('a singer’s badge', () => {
  it('shows the first character, in capitals, whatever the script', () => {
    expect(badgeLetter('  mika')).toBe('M')
    expect(badgeLetter('美香')).toBe('美')
    expect(badgeLetter('😀 Sam')).toBe('😀')
    expect(badgeLetter('')).toBe('?')
  })

  it('gives the same name the same colour every time', () => {
    expect(badgeHue('Mika')).toBe(badgeHue('Mika'))
    expect([342, 44, 168, 262, 204, 18]).toContain(badgeHue('美香'))
    expect(badgeHue('')).toBe(342)
  })
})
