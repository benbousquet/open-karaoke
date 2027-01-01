import { describe, expect, it } from 'vitest'
import { features } from './features'

describe('features not released yet', () => {
  it('keeps shared charts off', () => {
    // Turning this on is a release decision: it needs the charts database to exist first.
    expect(features.sharedCharts).toBe(false)
  })
})
