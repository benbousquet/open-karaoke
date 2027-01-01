import { describe, expect, it } from 'vitest'
import { chartPath, chartQuery } from './chartQuery'

describe('asking the relay for a chart', () => {
  it('reads back what it writes', () => {
    const path = chartPath('yKNxeF4KMsY', 272.277)
    const [pathname, search] = path.split('?')
    expect(chartQuery(pathname, `?${search}`)).toEqual({ videoId: 'yKNxeF4KMsY', seconds: 272.3 })
  })
  it('refuses anything that is not a video id and a sensible length', () => {
    expect(chartQuery('/charts/short', '?seconds=200')).toBeNull()
    expect(chartQuery('/charts/yKNxeF4KMsY/extra', '?seconds=200')).toBeNull()
    expect(chartQuery("/charts/yKNxeF4KM'Y", '?seconds=200')).toBeNull()
    expect(chartQuery('/charts/yKNxeF4KMsY', '')).toBeNull()
    expect(chartQuery('/charts/yKNxeF4KMsY', '?seconds=-5')).toBeNull()
    expect(chartQuery('/charts/yKNxeF4KMsY', '?seconds=abc')).toBeNull()
    expect(chartQuery('/charts/yKNxeF4KMsY', '?seconds=1e9')).toBeNull()
  })
})
