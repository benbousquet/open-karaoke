import type { Note } from './types'

/** How many seconds of melody one page of the pitch panel shows. */
export const PAGE_SECONDS = 8
/** Empty space before a page's first note, so the cursor has a run-up. */
const LEAD_SECONDS = 0.5

/** One screenful of note bars. `first` and `last` are note indexes, inclusive. */
export interface Page {
  start: number
  end: number
  first: number
  last: number
  /** When the last bar on this page finishes; the panel turns the page after it. */
  lastNoteEnd: number
}

/**
 * Cut the melody into pages of equal length in time.
 *
 * Every page uses the same time scale, so a bar of a given length always
 * means the same duration. A note that would run off the right edge starts
 * the next page instead of being split in two.
 */
export function buildPages(notes: Note[], span = PAGE_SECONDS): Page[] {
  const pages: Page[] = []
  let first = 0
  while (first < notes.length) {
    const start = notes[first].t - LEAD_SECONDS
    const end = start + span
    let last = first
    while (last + 1 < notes.length && notes[last + 1].t + notes[last + 1].d <= end) last++
    pages.push({ start, end, first, last, lastNoteEnd: notes[last].t + notes[last].d })
    first = last + 1
  }
  return pages
}

/**
 * Which page to show at `time`: the first one not yet finished. Between
 * phrases that is the upcoming page, shown early so the singer can read ahead.
 */
export function pageAt(pages: Page[], time: number): number {
  for (let index = 0; index < pages.length; index++) {
    if (pages[index].lastNoteEnd > time - 0.25) return index
  }
  return pages.length - 1
}
