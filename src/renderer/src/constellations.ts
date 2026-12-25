/**
 * The constellations drawn on the menu sky.
 *
 * Stars are placed in a unit square (x to the right, y downward) and joined
 * by `lines` (pairs of star indices, in the order they are traced). `at`
 * is where the figure sits in the window (fractions of its width and height),
 * `size` its span as a fraction of the window's shorter side, `turn` its tilt
 * in degrees. They sit in the middle of the window, between the sidebar and the
 * queue, where the sky shows through. Shapes are drawn from memory of the real
 * sky, not surveyed.
 */
export interface Constellation {
  name: { en: string; ja: string }
  at: [number, number]
  size: number
  turn: number
  /** x, y, brightness (1 = brightest, 3 = faint), and optionally a warm tint. */
  stars: [number, number, number, boolean?][]
  lines: [number, number][]
}

export const CONSTELLATIONS: Constellation[] = [
  {
    // The lyre: the musician's constellation, with brilliant Vega at its top.
    name: { en: 'Lyra', ja: 'こと座' },
    at: [0.25, 0.3],
    size: 0.16,
    turn: -12,
    stars: [
      [0.3, 0.02, 1],
      [0.52, 0.1, 3],
      [0.42, 0.28, 3],
      [0.64, 0.34, 3],
      [0.72, 0.9, 2],
      [0.5, 0.84, 2],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 0],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 2],
    ],
  },
  {
    // The swan, flying down the galaxy's band; also called the Northern Cross.
    name: { en: 'Cygnus', ja: 'はくちょう座' },
    at: [0.47, 0.24],
    size: 0.25,
    turn: 38,
    stars: [
      [0.5, 0, 1],
      [0.5, 0.34, 2],
      [0.5, 0.66, 3],
      [0.5, 1, 2, true],
      [0.9, 0.46, 2],
      [0.1, 0.3, 2],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [1, 4],
      [1, 5],
    ],
  },
  {
    name: { en: 'Cassiopeia', ja: 'カシオペヤ座' },
    at: [0.66, 0.44],
    size: 0.17,
    turn: 8,
    stars: [
      [0, 0.22, 2],
      [0.25, 0.72, 2],
      [0.5, 0.36, 1],
      [0.74, 0.8, 2],
      [1, 0.26, 3],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  },
  {
    name: { en: 'The Big Dipper', ja: '北斗七星' },
    at: [0.27, 0.74],
    size: 0.25,
    turn: -16,
    stars: [
      [0, 0.38, 2],
      [0.2, 0.22, 2],
      [0.36, 0.24, 1],
      [0.52, 0.32, 3],
      [0.56, 0.56, 2],
      [0.84, 0.6, 2],
      [0.87, 0.28, 1],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 3],
    ],
  },
  {
    // The hunter: red Betelgeuse at one shoulder, the three-star belt across the middle.
    name: { en: 'Orion', ja: 'オリオン座' },
    at: [0.63, 0.8],
    size: 0.26,
    turn: 6,
    stars: [
      [0.24, 0.08, 1, true],
      [0.7, 0.14, 2],
      [0.38, 0.5, 2],
      [0.48, 0.47, 2],
      [0.58, 0.44, 2],
      [0.3, 0.92, 2],
      [0.76, 0.86, 1],
    ],
    lines: [
      [0, 1],
      [0, 2],
      [2, 3],
      [3, 4],
      [4, 1],
      [2, 5],
      [5, 6],
      [6, 4],
    ],
  },
  {
    // Not in any atlas: this sky's own constellation, a single eighth note.
    name: { en: 'The Note', ja: 'おんぷ座' },
    at: [0.45, 0.58],
    size: 0.14,
    turn: 4,
    stars: [
      [0.16, 0.86, 1, true],
      [0.36, 0.78, 3],
      [0.4, 0.08, 2],
      [0.66, 0.24, 2],
      [0.76, 0.5, 3],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  },
]
