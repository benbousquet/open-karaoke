import { describe, expect, it } from 'vitest'
import { parseYouTubeUrl } from './youtube'

describe('parseYouTubeUrl', () => {
  it('reads the usual link shapes', () => {
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=abcdefghijk&t=10s')).toBe('abcdefghijk')
    expect(parseYouTubeUrl('https://youtu.be/abcdefghijk?si=x')).toBe('abcdefghijk')
    expect(parseYouTubeUrl('https://m.youtube.com/shorts/abc-efg_ijk')).toBe('abc-efg_ijk')
    expect(parseYouTubeUrl('https://music.youtube.com/watch?v=abcdefghijk')).toBe('abcdefghijk')
  })

  it('rejects everything else', () => {
    expect(parseYouTubeUrl('https://www.youtube.com/')).toBeNull()
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=short')).toBeNull()
    expect(parseYouTubeUrl('https://evil.example/watch?v=abcdefghijk')).toBeNull()
    expect(parseYouTubeUrl('https://youtube.com.evil.example/watch?v=abcdefghijk')).toBeNull()
    expect(parseYouTubeUrl('file:///etc/passwd')).toBeNull()
    expect(parseYouTubeUrl('not a url')).toBeNull()
  })
})
