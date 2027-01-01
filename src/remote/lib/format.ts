/** Small pieces of text and colour the screens share. */

/** "3:07" for a length in seconds; nothing at all for zero or unknown. */
export function clock(seconds: number | null | undefined): string {
  if (!seconds) return ''
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** A key change with its sign: "+2", "-3", "0". */
export const signed = (value: number): string => (value > 0 ? '+' : '') + value

const HUES = [342, 44, 168, 262, 204, 18]

/** The colour of a singer's badge: the same name always gets the same one. */
export function badgeHue(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return HUES[hash % HUES.length]
}

/** The letter on a singer's badge: the first character of the name, whatever the script. */
export function badgeLetter(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?'
}
