import { semitonesOff } from './pitch'
import { buildPages } from './pages'
import { NOTE_HIT_SHARE, type ScoreKeeper } from './scoring'
import { TECHNIQUES, TechniqueSpotter, type Technique, type TechniqueEvent } from './techniques'
import type { Note } from './types'

/** Notes at least this long count as "long tones". */
export const LONG_NOTE_SECONDS = 1
/** A long tone is "held" when this share of it was earned. */
const LONG_NOTE_HELD_SHARE = 0.8
/** Singing within this many semitones of where you settled on a note counts as steady. */
const STEADY_SEMITONES = 0.5
/** Coming in this late (on average) scores zero for timing. */
const WORST_LAG_SECONDS = 0.4
/** A wobble shorter than this is not counted as vibrato. */
const MIN_VIBRATO_SECONDS = 0.25
/** Vibrato on this share of your long-tone time earns full marks. */
const FULL_VIBRATO_SHARE = 0.25

/**
 * Spots vibrato: a regular wobble in pitch, a few times a second.
 *
 * Looks at the last half second of singing, removes any overall slide, and
 * checks that what is left swings up and down at a vibrato-like speed and
 * depth. Steady notes swing too little, slides don't swing back, and
 * shaky noise swings too fast.
 */
export class VibratoDetector {
  private samples: { time: number; midi: number }[] = []
  private idleSince = -Infinity
  private heldFor = 0
  private counted = false
  active = false
  count = 0
  seconds = 0

  /** True while a vibrato long enough to count is being sung. */
  get showing(): boolean {
    return this.active && this.counted
  }

  push(time: number, dt: number, midi: number | null): boolean {
    const previous = this.samples[this.samples.length - 1]
    if (midi == null || (previous && Math.abs(midi - previous.midi) > 1.5)) {
      this.samples = []
      this.stop(time)
      return false
    }
    this.samples.push({ time, midi })
    while (this.samples[0].time < time - 0.5) this.samples.shift()

    const span = time - this.samples[0].time
    if (span < 0.4 || this.samples.length < 12) return this.active

    // Fit a straight line through the window and keep what deviates from it.
    const n = this.samples.length
    let sumT = 0
    let sumM = 0
    for (const s of this.samples) {
      sumT += s.time
      sumM += s.midi
    }
    const meanT = sumT / n
    const meanM = sumM / n
    let top = 0
    let bottom = 0
    for (const s of this.samples) {
      top += (s.time - meanT) * (s.midi - meanM)
      bottom += (s.time - meanT) ** 2
    }
    const slope = bottom > 0 ? top / bottom : 0

    let low = Infinity
    let high = -Infinity
    let crossings = 0
    let side = 0
    for (const s of this.samples) {
      const wobble = s.midi - meanM - slope * (s.time - meanT)
      low = Math.min(low, wobble)
      high = Math.max(high, wobble)
      const now = wobble > 0.03 ? 1 : wobble < -0.03 ? -1 : 0
      if (now !== 0 && side !== 0 && now !== side) crossings++
      if (now !== 0) side = now
    }
    const rate = crossings / 2 / span // full swings per second
    const depth = (high - low) / 2 // semitones either side

    if (rate >= 4 && rate <= 9 && depth >= 0.12 && depth <= 1.2) {
      if (!this.active && time - this.idleSince > 0.3) this.counted = false
      this.active = true
      this.heldFor += dt
      // A wobble has to last a moment before it counts: speech and scoops
      // between notes can look like vibrato for a few frames.
      if (this.heldFor >= MIN_VIBRATO_SECONDS) {
        if (!this.counted) {
          this.counted = true
          this.count++
          this.seconds += this.heldFor - dt
        }
        this.seconds += dt
      }
    } else {
      this.stop(time)
    }
    return this.active && this.counted
  }

  private stop(time: number): void {
    if (this.active) this.idleSince = time
    this.active = false
    this.heldFor = 0
  }
}

/** The end-of-song report. Scores are 0-100; null means "nothing to measure". */
export interface Analysis {
  pitch: number
  stability: number | null
  longTone: number | null
  vibrato: number | null
  timing: number | null
  /** Use of soft and loud. Filled in from the voice report; null without a microphone on the computer. */
  dynamics: number | null
  vibratoCount: number
  vibratoSeconds: number
  longTonesHeld: number
  longTonesTotal: number
  /** How many times each technique was spotted. */
  techniques: Record<Technique, number>
  /** Share of each page's notes that was earned, 0-1, in song order. */
  sections: number[]
}

/**
 * Watches a performance alongside the ScoreKeeper and measures the things
 * the score alone does not show: steadiness, long tones, vibrato, timing.
 */
export class PerformanceAnalyzer {
  readonly vibrato = new VibratoDetector()
  /** Every technique spotted so far, in order. The pitch panel draws these. */
  readonly events: TechniqueEvent[] = []
  private readonly spotter: TechniqueSpotter
  private readonly offsets: number[][]
  private readonly firstCredit: (number | null)[]
  private settled = 0
  /** Notes hit in a row, as of the last finished note. */
  combo = 0
  longTonesHeld = 0

  constructor(
    private readonly notes: Note[],
    private readonly keeper: ScoreKeeper,
  ) {
    this.offsets = notes.map(() => [])
    this.firstCredit = notes.map(() => null)
    this.spotter = new TechniqueSpotter(notes)
  }

  count(kind: Technique): number {
    return this.events.reduce((total, event) => total + (event.kind === kind ? 1 : 0), 0)
  }

  /** Call every frame with what the scorer just decided. */
  update(time: number, dt: number, sungMidi: number | null, noteIndex: number, credit: number | null): void {
    const vibratos = this.vibrato.count
    this.vibrato.push(time, dt, noteIndex >= 0 ? sungMidi : null)
    if (this.vibrato.count > vibratos && noteIndex >= 0) this.events.push({ kind: 'vibrato', time, note: noteIndex })
    for (const kind of this.spotter.push(time, sungMidi, noteIndex, this.vibrato.active)) {
      this.events.push({ kind, time, note: noteIndex >= 0 ? noteIndex : Math.max(this.settled - 1, 0) })
    }
    if (noteIndex >= 0 && sungMidi != null && credit != null && credit > 0) {
      this.offsets[noteIndex].push(semitonesOff(sungMidi, this.notes[noteIndex].p))
      this.firstCredit[noteIndex] ??= time
    }
    // Settle every note that has now finished.
    while (this.settled < this.notes.length && this.notes[this.settled].t + this.notes[this.settled].d <= time) {
      const share = this.keeper.share(this.settled)
      this.combo = share >= NOTE_HIT_SHARE ? this.combo + 1 : 0
      if (this.notes[this.settled].d >= LONG_NOTE_SECONDS && share >= LONG_NOTE_HELD_SHARE) {
        this.longTonesHeld++
        const note = this.notes[this.settled]
        this.events.push({ kind: 'longTone', time: note.t + note.d, note: this.settled })
      }
      this.settled++
    }
  }

  report(time = Infinity): Analysis {
    const { notes, keeper } = this
    const past = (note: Note) => note.t + note.d <= time

    // Stability: of the singing that earned credit, how much stayed close to
    // the pitch the singer settled on for that note.
    let steady = 0
    let voiced = 0
    for (const offsets of this.offsets) {
      if (offsets.length < 6) continue
      const middle = [...offsets].sort((a, b) => a - b)[offsets.length >> 1]
      steady += offsets.filter((offset) => Math.abs(offset - middle) <= STEADY_SEMITONES).length
      voiced += offsets.length
    }

    // Timing: how soon after each note began the singer first earned credit.
    let lag = 0
    let entries = 0
    notes.forEach((note, index) => {
      const first = this.firstCredit[index]
      if (first == null || !past(note)) return
      lag += Math.max(first - note.t, 0)
      entries++
    })

    let longTotal = 0
    let longSeconds = 0
    let longShare = 0
    notes.forEach((note, index) => {
      if (note.d < LONG_NOTE_SECONDS || !past(note)) return
      longTotal++
      longSeconds += note.d
      longShare += keeper.share(index)
    })

    const sections = buildPages(notes)
      .filter((page) => page.lastNoteEnd <= time)
      .map((page) => {
        let earned = 0
        let possible = 0
        for (let index = page.first; index <= page.last; index++) {
          earned += keeper.share(index) * notes[index].d
          possible += notes[index].d
        }
        return possible > 0 ? earned / possible : 0
      })

    return {
      pitch: keeper.summary(time).score,
      stability: voiced > 0 ? (100 * steady) / voiced : null,
      longTone: longTotal > 0 ? (100 * longShare) / longTotal : null,
      vibrato: longSeconds > 0 ? Math.min(100, (100 * this.vibrato.seconds) / (FULL_VIBRATO_SHARE * longSeconds)) : null,
      timing: entries > 0 ? 100 * Math.max(1 - lag / entries / WORST_LAG_SECONDS, 0) : null,
      dynamics: null,
      vibratoCount: this.vibrato.count,
      vibratoSeconds: this.vibrato.seconds,
      longTonesHeld: this.longTonesHeld,
      longTonesTotal: longTotal,
      techniques: Object.fromEntries(TECHNIQUES.map((kind) => [kind, this.count(kind)])) as Record<Technique, number>,
      sections,
    }
  }
}
