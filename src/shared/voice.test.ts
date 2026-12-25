import { describe, expect, it } from 'vitest'
import type { Note } from './types'
import { describeTone, measureSound, PITCH_EDGES, VoiceProfile, voiceNotes, VOLUME_POINTS, type VoiceSound } from './voice'

const RATE = 24000

/** A steady tone made of harmonics; `tilt` is how fast they die away (bigger = duller). */
function tone(hz: number, tilt: number, gain = 0.2, noise = 0): Float32Array {
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  return Float32Array.from({ length: 2048 }, (_, i) => {
    let sample = 0
    for (let harmonic = 1; harmonic * hz < 9000; harmonic++) sample += Math.sin((2 * Math.PI * harmonic * hz * i) / RATE) / harmonic ** tilt
    return gain * sample + noise * random()
  })
}

describe('measureSound', () => {
  it('reads loudness in decibels: half the size is 6 dB quieter', () => {
    const full = measureSound(tone(220, 2, 0.2), RATE)
    const half = measureSound(tone(220, 2, 0.1), RATE)
    expect(full.db - half.db).toBeCloseTo(6.02, 1)
    expect(full.db).toBeLessThan(0)
  })

  it('hears a tone with strong upper harmonics as brighter and more ringing', () => {
    const dull = measureSound(tone(220, 2.5), RATE)
    const bright = measureSound(tone(220, 0.6), RATE)
    expect(bright.centroid).toBeGreaterThan(dull.centroid * 1.5)
    expect(bright.ring).toBeGreaterThan(dull.ring + 10)
  })

  it('puts a pure tone where it is, and notices clipping', () => {
    const pure = Float32Array.from({ length: 2048 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 1000 * i) / RATE))
    expect(measureSound(pure, RATE).centroid).toBeGreaterThan(950)
    expect(measureSound(pure, RATE).centroid).toBeLessThan(1050)
    expect(measureSound(pure, RATE).clipped).toBe(false)
    expect(measureSound(pure.map((sample) => Math.max(-1, Math.min(1, sample * 5))), RATE).clipped).toBe(true)
  })
})

// Three phrases climbing in pitch, a long note in each. With so few notes the
// song's range splits in two: 62 and above is its high part.
const notes: Note[] = [
  { t: 1, d: 2, p: 55 },
  { t: 3.5, d: 1, p: 57 },
  { t: 5, d: 2, p: 62 },
  { t: 7.5, d: 1, p: 60 },
  { t: 9, d: 2, p: 67 },
  { t: 11.5, d: 1, p: 69 },
]

const sound = (over: Partial<VoiceSound> = {}): VoiceSound => ({ db: -20, centroid: 1400, ring: -22, clarity: 0.95, clipped: false, ...over })

/** Sing the whole song at 50 frames a second. */
function sing(voice: (note: Note, place: number, index: number) => { midi: number; sound: VoiceSound | null }, late = 0): VoiceProfile {
  const profile = new VoiceProfile(notes)
  for (let frame = 0; frame < 13 * 50; frame++) {
    const time = frame / 50
    const index = notes.findIndex((note) => note.t <= time && time < note.t + note.d)
    if (index < 0 || time < notes[index].t + late) continue
    const { midi, sound: heard } = voice(notes[index], (time - notes[index].t) / notes[index].d, index)
    profile.push(time, 0.02, midi, index, heard)
  }
  return profile
}

describe('VoiceProfile', () => {
  it('finds a steady, accurate voice in tune and on time', () => {
    const report = sing((note) => ({ midi: note.p + 0.05, sound: sound() })).report()
    expect(report.pitch!.cents).toBeCloseTo(5, 0)
    expect(report.pitch!.inTune).toBeCloseTo(1)
    expect(report.pitch!.spread).toHaveLength(PITCH_EDGES.length + 1)
    expect(report.pitch!.lowest).toBe(55)
    expect(report.pitch!.highest).toBe(69)
    expect(report.timing!.lagMs).toBeLessThan(25)
    expect(report.volume!.range).toBeCloseTo(0)
    expect(report.volume!.curve).toHaveLength(VOLUME_POINTS)
    expect(report.volume!.level).toBe('good')
  })

  it('tells high notes sung flat from the rest, an octave down included', () => {
    const report = sing((note) => ({ midi: note.p - 12 - (note.p >= 62 ? 0.4 : 0), sound: sound() })).report()
    expect(report.pitch!.highCents).toBeCloseTo(-40, 0)
    expect(report.pitch!.lowCents).toBeCloseTo(0, 0)
    expect(report.pitch!.highest).toBe(57) // what was really sung, not the octave it was scored in
  })

  it('measures soft-to-loud range, louder high notes, and long notes that fade', () => {
    const report = sing((note, place) => ({ midi: note.p, sound: sound({ db: (note.p >= 62 ? -18 : -28) - place * 9 }) })).report()
    expect(report.volume!.range).toBeGreaterThan(9)
    expect(report.volume!.dynamics).toBeGreaterThan(50)
    expect(report.volume!.highLift).toBeGreaterThan(8)
    expect(report.volume!.fade).toBeLessThan(-4)
    const curve = report.volume!.curve.filter((value): value is number => value != null)
    expect(Math.min(...curve)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...curve)).toBeLessThanOrEqual(1)
  })

  it('reports how late notes are joined', () => {
    expect(sing((note) => ({ midi: note.p, sound: sound() }), 0.2).report().timing!.lagMs).toBeCloseTo(200, -1)
  })

  it('describes pitch but not sound for a phone, and nothing from too little singing', () => {
    const phone = sing((note) => ({ midi: note.p, sound: null })).report()
    expect(phone.volume).toBeNull()
    expect(phone.tone).toBeNull()
    expect(phone.pitch).not.toBeNull()
    expect(new VoiceProfile(notes).report()).toEqual({ seconds: 0, volume: null, tone: null, pitch: null, timing: null })
  })

  it('flags a microphone that is too close or too quiet', () => {
    expect(sing((note) => ({ midi: note.p, sound: sound({ clipped: true }) })).report().volume!.level).toBe('hot')
    expect(sing((note) => ({ midi: note.p, sound: sound({ db: -50 }) })).report().volume!.level).toBe('low')
  })
})

describe('putting it into words', () => {
  it('names a tone by colour and texture', () => {
    expect(describeTone({ brightness: 0.2, clarity: 0.9, ring: 0.5 })).toEqual({ colour: 'warm', texture: 'clear' })
    expect(describeTone({ brightness: 0.8, clarity: 0.1, ring: 0.5 })).toEqual({ colour: 'bright', texture: 'airy' })
    expect(describeTone({ brightness: 0.5, clarity: 0.5, ring: 0.5 })).toEqual({ colour: 'balanced', texture: 'smooth' })
  })

  it('leads with praise, then what to work on, and never says more than three things', () => {
    const report = sing((note, place, index) => ({ midi: note.p - (index >= 4 ? 0.4 : 0), sound: sound({ db: (note.p >= 62 ? -18 : -28) - place * 9 }) })).report()
    const notes = voiceNotes(report)
    expect(notes.length).toBeLessThanOrEqual(3)
    expect(notes[0].tone).toBe('good')
    expect(notes.map((note) => note.kind)).toContain('highFlat')
    expect(notes.map((note) => note.kind)).toContain('fading')
  })

  it('puts a bad microphone signal ahead of everything else to fix', () => {
    const report = sing((note) => ({ midi: note.p + 0.3, sound: sound({ clipped: true }) })).report()
    const tries = voiceNotes(report).filter((note) => note.tone === 'try')
    expect(tries[0].kind).toBe('tooClose')
    expect(tries[1]).toEqual({ kind: 'sharp', tone: 'try', n: 30 })
  })

  it('has nothing to say about nothing', () => {
    expect(voiceNotes(new VoiceProfile(notes).report())).toEqual([])
  })
})
