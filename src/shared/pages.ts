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

/** A page may be squeezed to show this many seconds, so that one long lyric line stays on one page. */
const LONGEST_PAGE_SECONDS = 14
/** Singing this long after its lyric line's last note is not part of that line (an ad-lib, a backing voice). */
const LOOSE_GAP_SECONDS = 2

/** The part of a lyric line the pages need: when it starts. */
interface LineTimes {
  start: number
}

/**
 * The notes sorted into runs that must stay on one page: each lyric line's
 * notes are one run. Returns the index of every run's first note.
 */
function lineRuns(notes: Note[], lines: LineTimes[]): number[] {
  const firsts: number[] = []
  let line = -1
  notes.forEach((note, index) => {
    // A note belongs to the last line that has begun; the bar is drawn a touch before the word lights.
    let now = line
    while (now + 1 < lines.length && lines[now + 1].start <= note.t + 0.15) now++
    const previous = notes[index - 1]
    const loose = previous != null && note.t - (previous.t + previous.d) >= LOOSE_GAP_SECONDS
    if (index === 0 || now !== line || loose) firsts.push(index)
    line = now
  })
  return firsts
}

/**
 * Cut the melody into pages.
 *
 * With no lyrics, every page is the same length in time and a new one begins
 * wherever the last filled up. A note that would run off the right edge
 * starts the next page instead of being split in two.
 *
 * With lyrics, a page only ever turns between two lines: each page takes as
 * many whole lines as fit, so the bars for the words on screen are all in
 * view together. A line too long for a page gets a page to itself, squeezed
 * to fit; only a line longer than LONGEST_PAGE_SECONDS is cut.
 *
 * @param lines the lyric lines, in order; leave out to cut by time alone
 */
export function buildPages(notes: Note[], lines: LineTimes[] = [], span = PAGE_SECONDS): Page[] {
  const pages: Page[] = []
  const endOf = (index: number) => notes[index].t + notes[index].d
  // Where each run ends: the note before the next run's first.
  const runs = lines.length > 0 ? lineRuns(notes, lines) : notes.map((_note, index) => index)
  const lastOfRun = (run: number) => (run + 1 < runs.length ? runs[run + 1] - 1 : notes.length - 1)

  let run = 0
  while (run < runs.length) {
    const first = runs[run]
    const start = notes[first].t - LEAD_SECONDS
    let end = start + span
    let last = lastOfRun(run)
    if (endOf(last) <= end) {
      // Room to spare: take the lines that follow, while they fit whole.
      while (run + 1 < runs.length && endOf(lastOfRun(run + 1)) <= end) last = lastOfRun(++run)
      run++
    } else if (endOf(last) - start <= LONGEST_PAGE_SECONDS) {
      // One long line: the page is squeezed to hold all of it.
      end = endOf(last) + LEAD_SECONDS
      run++
    } else {
      // Longer than any page: cut it by time, and carry on from the cut.
      last = first
      while (last + 1 < notes.length && endOf(last + 1) <= end) last++
      if (last >= lastOfRun(run)) run++
      else runs[run] = last + 1
    }
    pages.push({ start, end, first, last, lastNoteEnd: endOf(last) })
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
