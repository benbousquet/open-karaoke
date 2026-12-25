import type { Technique } from './techniques'

/**
 * How each technique looks: a name, a colour, and a small glyph.
 *
 * The glyph is an SVG path on a 20-unit square, drawn as a rounded stroke.
 * Keeping it as plain path data lets the same shape be used on the canvas
 * (the pitch panel) and in ordinary markup (the counters and the report).
 */
export const TECHNIQUE_ART: Record<Technique, { label: string; color: string; path: string }> = {
  vibrato: { label: 'Vibrato', color: '#ffcf3a', path: 'M2.5 10c1.6-5 3.4-5 5 0s3.4 5 5 0 3.4-5 5 0' },
  scoop: { label: 'Scoop', color: '#53e0ff', path: 'M3 15.5c6.5 0 10.5-3 12.5-10M11.5 6l4-1 1 4' },
  turn: { label: 'Turn', color: '#ff9a3d', path: 'M2.5 13.5h4c1.5 0 2-8 3.5-8s2 8 3.5 8h4' },
  fall: { label: 'Fall', color: '#8ee07f', path: 'M3 4.5c6.5 0 10.5 3 12.5 10M11.5 14l4 1 1-4' },
  longTone: { label: 'Long tone', color: '#ff7a95', path: 'M2.5 10h11M16 7.5l1.2 2.5-1.2 2.5L14.8 10z' },
}
