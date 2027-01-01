import { afterEach, describe, expect, it } from 'vitest'
import { cloudAllowed, readCloudSetting, setCloudAllowed } from './cloud'

afterEach(() => setCloudAllowed(true))

describe('the Open Karaoke cloud switch', () => {
  it('is on until it is switched off', () => {
    expect(cloudAllowed()).toBe(true)
    setCloudAllowed(false)
    expect(cloudAllowed()).toBe(false)
  })
  it('reads a saved setting as on unless it says off', () => {
    expect(readCloudSetting(undefined)).toBe(true)
    expect(readCloudSetting(true)).toBe(true)
    expect(readCloudSetting('no')).toBe(true)
    expect(readCloudSetting(false)).toBe(false)
  })
})
