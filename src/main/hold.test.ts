import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HoldLease, RENEW_EVERY_MS } from './hold'

describe('HoldLease', () => {
  let dir = ''
  let file = ''
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'hold-test-'))
    file = path.join(dir, 'processing-hold')
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('starts with no hold, and clears one left behind by an earlier run', () => {
    writeFileSync(file, 'left over')
    const lease = new HoldLease(file)
    expect(lease.held).toBe(false)
    expect(existsSync(file)).toBe(false)
  })

  it('puts the file there while it holds and takes it away after', () => {
    const lease = new HoldLease(file)
    lease.set(true)
    expect(lease.held).toBe(true)
    expect(Number(readFileSync(file, 'utf8'))).toBeGreaterThan(0)
    lease.set(false)
    expect(lease.held).toBe(false)
    expect(existsSync(file)).toBe(false)
  })

  it('keeps the hold fresh for as long as it lasts', () => {
    const lease = new HoldLease(file)
    lease.set(true)
    const long_ago = new Date(Date.now() - 3_600_000)
    utimesSync(file, long_ago, long_ago)
    vi.advanceTimersByTime(RENEW_EVERY_MS + 10)
    expect(Date.now() - statSync(file).mtimeMs).toBeLessThan(60_000)
    lease.set(false)
  })

  it('stops renewing once let go', () => {
    const lease = new HoldLease(file)
    lease.set(true)
    lease.set(false)
    vi.advanceTimersByTime(RENEW_EVERY_MS * 3)
    expect(existsSync(file)).toBe(false)
  })

  it('is not upset by being told the same thing twice', () => {
    const lease = new HoldLease(file)
    lease.set(false)
    lease.set(true)
    lease.set(true)
    vi.advanceTimersByTime(RENEW_EVERY_MS + 10)
    lease.set(false)
    lease.set(false)
    expect(existsSync(file)).toBe(false)
  })

  it('carries on when the file cannot be written', () => {
    const lease = new HoldLease(path.join(dir, 'no-such-folder', 'hold'))
    expect(() => lease.set(true)).not.toThrow()
    expect(lease.held).toBe(true)
    expect(() => lease.set(false)).not.toThrow()
  })
})
