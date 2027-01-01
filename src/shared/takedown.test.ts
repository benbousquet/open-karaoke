import { describe, expect, it } from 'vitest'
import { takedownSql } from './takedown'

describe('taking down a video’s charts', () => {
  it('bans the video and hides its charts in one go', () => {
    const sql = takedownSql('dQw4w9WgXcQ', { now: '2027-01-01T00:00:00.000Z', note: "owner's request" })
    expect(sql).toBe(
      [
        "insert into takedown (video_id, created_at, note) values ('dQw4w9WgXcQ', '2027-01-01T00:00:00.000Z', 'owner''s request') on conflict (video_id) do nothing;",
        "update chart set removed_at = '2027-01-01T00:00:00.000Z' where video_id = 'dQw4w9WgXcQ' and removed_at is null;",
      ].join('\n'),
    )
  })

  it('lifts the ban', () => {
    expect(takedownSql('dQw4w9WgXcQ', { undo: true })).toBe("delete from takedown where video_id = 'dQw4w9WgXcQ';")
  })

  it('takes nothing that is not a video id', () => {
    expect(() => takedownSql("x'; drop table chart;--")).toThrow()
    expect(() => takedownSql('')).toThrow()
  })
})
