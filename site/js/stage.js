// A small working model of the singing screen: the melody as bars, a voice
// drawn over it, words that fill in as they are sung, and a score at the end.
//
// The tune is Beethoven's "Ode to Joy" (1824). The words were written for
// this page. The judging follows the app's own rules (src/shared/scoring.ts):
// Hard counts singing within one semitone; Easy counts anything within two in
// full, fading to nothing at three, and pulls the drawn line onto the note.

import { listen, midiFromHz } from './pitch.js'

const BEAT = 0.5
const LEAD = 1.5
const LOW = 52
const HIGH = 76
const WINDOWS = { easy: { full: 2, none: 3 }, hard: { full: 1, none: 1 } }
/** How far the drawn voice is pulled onto the bar in Easy. */
const MAGNET = 0.8
/** In Easy, coming in up to this late on a note is forgiven once you are on it. */
const LATE_GRACE = 0.3
const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const noteName = (midi) => NOTE_NAMES[((Math.round(midi) % 12) + 12) % 12] + (Math.floor(Math.round(midi) / 12) - 1)

// The song, a page of the pitch panel at a time: its words, each word's
// syllables as [midi, beats].
const LINES = [
  [
    ['Snow', [[64, 1]]],
    ['is', [[64, 1]]],
    ['falling', [[65, 1], [67, 1]]],
    ['on', [[67, 1]]],
    ['the', [[65, 1]]],
    ['rooftops,', [[64, 1], [62, 1]]],
    ['every', [[60, 1], [60, 1]]],
    ['window', [[62, 1], [64, 1]]],
    ['glows', [[64, 1.5]]],
    ['tonight', [[62, 0.5], [62, 2]]],
  ],
  [
    ['Pass', [[64, 1]]],
    ['the', [[64, 1]]],
    ['mic', [[65, 1]]],
    ['and', [[67, 1]]],
    ['pick', [[67, 1]]],
    ['a', [[65, 1]]],
    ['number,', [[64, 1], [62, 1]]],
    ['sing', [[60, 1]]],
    ['it', [[60, 1]]],
    ['loud', [[62, 1]]],
    ['and', [[64, 1]]],
    ['sing', [[62, 1.5]]],
    ['it', [[60, 0.5]]],
    ['bright', [[60, 2]]],
  ],
]
/** Each page holds two lyric lines: the second begins at this word. */
const BREAKS = [6, 7]
// A bass note under each bar, as [beat within the page, midi].
const BASS = [
  [[0, 48], [4, 43], [8, 48], [12, 43]],
  [[0, 48], [4, 43], [8, 48], [12, 43], [13.5, 48]],
]
const BOARD = [
  { name: 'Alex', score: 91.337 },
  { name: 'Sam', score: 80.905 },
]

/** How much of a moment's singing counts, 0-1 (the app's judgeFrame). */
function judge(sung, target, mode) {
  if (sung === null) return 0
  const off = Math.abs(sung - target)
  const { full, none } = WINDOWS[mode]
  if (off <= full) return 1
  if (off >= none) return 0
  return (none - off) / (none - full)
}

export function startStage(root) {
  const $ = (id) => root.querySelector('#' + id)
  const canvas = $('pitch-canvas')
  const panel = $('pitch')
  const c = canvas.getContext('2d')
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---- the song, laid out in seconds
  const notes = []
  const words = []
  const lyrics = []
  const lineSpans = [LEAD, LEAD]
  let clock = LEAD
  LINES.forEach((line, lineIndex) => {
    lineSpans[lineIndex] = clock
    line.forEach(([text, syllables], wordIndex) => {
      // Four lyric lines take turns on two rows, so the next one is always readable.
      if (wordIndex === 0 || wordIndex === BREAKS[lineIndex]) {
        const el = document.createElement('span')
        el.className = 'lyric'
        $('line-' + (lyrics.length % 2)).append(el)
        lyrics.push({ el, from: clock })
      }
      const holder = lyrics[lyrics.length - 1].el
      const span = document.createElement('span')
      span.className = 'w'
      span.textContent = text
      holder.append(span, ' ')
      const word = { span, from: clock, to: clock, shown: -1 }
      for (const [midi, beats] of syllables) {
        notes.push({ t: clock, d: beats * BEAT, p: midi, line: lineIndex, index: notes.length })
        clock += beats * BEAT
      }
      word.to = clock
      words.push(word)
    })
  })
  const END = clock + 0.6
  const lineEnd = (line) => (line === LINES.length - 1 ? clock : lineSpans[line + 1])
  const total = notes.reduce((sum, note) => sum + note.d, 0)

  // ---- the pretend singer: the same every time, a little off as a person would be
  let seed = 11
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const plan = notes.map((note, index) => ({
    off: index === 9 ? 3.3 : index === 24 ? -3.4 : (random() - 0.5) * 0.36,
    scoop: index === 4 || index === 18,
    late: 0.01 + random() * 0.03,
  }))

  // ---- what changes while it runs
  const state = {
    playing: false,
    at: 0,
    voice: 'auto',
    mode: 'easy',
    key: 0,
    sound: true,
    steer: 64,
    done: false,
  }
  let run = freshRun()
  function freshRun() {
    return {
      held: notes.map(() => 0),
      forgiven: notes.map(() => false),
      // The last moment judged in each note, and what it earned: the sliver after it, up to the note's end, earns the same.
      last: notes.map(() => null),
      slots: notes.map(() => new Uint8Array(24)),
      samples: [],
      judged: -1,
      sounded: -1,
      bass: -1,
      combo: 0,
      best: 0,
      hit: 0,
      counts: { vibrato: 0, scoop: 0, long: 0 },
      badges: [],
    }
  }

  // ---- sound: a plucked guide melody and a bass, made here, no recordings
  let audio = null
  let master = null
  function ensureAudio() {
    if (audio) return
    const Context = window.AudioContext || window.webkitAudioContext
    if (!Context) return
    audio = new Context()
    master = audio.createGain()
    master.gain.value = state.sound ? 0.5 : 0
    master.connect(audio.destination)
  }
  function pluck(midi, seconds, level, type) {
    if (!audio || !state.sound) return
    const now = audio.currentTime
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = type
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + 0.015)
    gain.gain.exponentialRampToValueAtTime(level * 0.35, now + Math.min(seconds, 0.5))
    gain.gain.linearRampToValueAtTime(0.0001, now + seconds)
    osc.connect(gain).connect(master)
    osc.start(now)
    osc.stop(now + seconds + 0.05)
  }

  // ---- the microphone, only if asked for
  let mic = null
  async function openMic() {
    try {
      ensureAudio()
      mic = await listen(audio)
      say('Microphone: sing the tune in any octave. The pitch is worked out in this page; no sound is sent or kept.')
    } catch {
      mic = null
      root.querySelector('input[name=voice][value=steer]').checked = true
      setVoice('steer')
      say('No microphone: the browser did not allow one, so you are steering instead. Move up and down over the melody.')
    }
  }
  function closeMic() {
    mic?.close()
    mic = null
  }

  // ---- drawing
  let width = 0
  let height = 0
  function size() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    width = panel.clientWidth
    height = panel.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    draw()
  }
  const PAD = 16
  const rowHeight = () => (height - 2 * PAD) / (HIGH - LOW)
  const yOf = (midi) => height - PAD - (midi - LOW) * rowHeight()
  const midiAt = (y) => LOW + (height - PAD - y) / rowHeight()
  const pageOf = (time) => (time >= lineSpans[1] ? 1 : 0)
  const xOf = (time, page) => PAD + ((time - lineSpans[page]) / (lineEnd(page) - lineSpans[page])) * (width - 2 * PAD)

  function draw() {
    const time = state.at
    const page = pageOf(time)
    const row = rowHeight()
    c.clearRect(0, 0, width, height)
    // Faint staff lines, one per semitone pair.
    c.strokeStyle = 'rgba(170,214,250,0.07)'
    c.lineWidth = 1
    for (let midi = LOW; midi <= HIGH; midi += 2) {
      c.beginPath()
      c.moveTo(0, Math.round(yOf(midi)) + 0.5)
      c.lineTo(width, Math.round(yOf(midi)) + 0.5)
      c.stroke()
    }
    const thick = Math.max(7, Math.min(row * 1.25, 12))
    const window = WINDOWS[state.mode]
    for (const note of notes) {
      if (note.line !== page) continue
      const x = xOf(note.t, page)
      const w = xOf(note.t + note.d, page) - x - 3
      const y = yOf(note.p + state.key)
      // How close counts: a wide band in Easy, a narrow one in Hard.
      c.fillStyle = state.mode === 'easy' ? 'rgba(69,227,197,0.07)' : 'rgba(255,138,92,0.1)'
      c.beginPath()
      c.roundRect(x, y - window.full * row - thick / 2, w, window.full * row * 2 + thick, 6)
      c.fill()
      c.fillStyle = 'rgba(150,178,214,0.5)'
      c.beginPath()
      c.roundRect(x, y - thick / 2, w, thick, thick / 2)
      c.fill()
      // Gold for every part of it that was held.
      const slots = run.slots[note.index]
      c.fillStyle = '#ffcf3a'
      for (let slot = 0; slot < slots.length; slot++) {
        if (!slots[slot]) continue
        let last = slot
        while (last + 1 < slots.length && slots[last + 1]) last++
        c.beginPath()
        c.roundRect(x + (slot / slots.length) * w, y - thick / 2, ((last - slot + 1) / slots.length) * w, thick, thick / 2)
        c.fill()
        slot = last
      }
      if (time >= note.t && time < note.t + note.d && !state.done) {
        c.strokeStyle = 'rgba(255,255,255,0.9)'
        c.lineWidth = 2
        c.beginPath()
        c.roundRect(x - 1, y - thick / 2 - 1, w + 2, thick + 2, thick / 2 + 1)
        c.stroke()
      }
    }
    // The voice: bright where it was on the note, faint where it was not.
    c.lineWidth = 2.6
    c.lineJoin = c.lineCap = 'round'
    let previous = null
    for (const sample of run.samples) {
      const note = notes[sample.note]
      if (note.line !== page) {
        previous = null
        continue
      }
      const point = { x: xOf(sample.t, page), y: yOf(note.p + state.key + sample.rel), on: sample.on, t: sample.t }
      if (previous && point.t - previous.t < 0.12) {
        c.strokeStyle = point.on ? '#7fe3ff' : 'rgba(127,227,255,0.3)'
        c.beginPath()
        c.moveTo(previous.x, previous.y)
        c.lineTo(point.x, point.y)
        c.stroke()
      }
      previous = point
    }
    // What was spotted, on the bar where it happened.
    for (const badge of run.badges) {
      const note = notes[badge.note]
      if (note.line !== page) continue
      const x = xOf(note.t + note.d * badge.at, page)
      const y = yOf(note.p + state.key) - thick / 2 - 15
      c.fillStyle = badge.colour
      c.beginPath()
      c.arc(x, y, 10, 0, Math.PI * 2)
      c.fill()
      c.strokeStyle = '#08162e'
      c.lineWidth = 2
      c.beginPath()
      if (badge.kind === 'vibrato') {
        c.moveTo(x - 6, y)
        c.bezierCurveTo(x - 3, y - 7, x - 2, y + 7, x, y)
        c.bezierCurveTo(x + 2, y - 7, x + 3, y + 7, x + 6, y)
      } else if (badge.kind === 'scoop') {
        c.moveTo(x - 5, y + 4)
        c.quadraticCurveTo(x + 2, y + 4, x + 5, y - 4)
      } else {
        c.moveTo(x - 6, y)
        c.lineTo(x + 6, y)
      }
      c.stroke()
    }
    // The cursor, and a triangle on it at the pitch being sung.
    if (time > 0 && !state.done) {
      const x = Math.max(xOf(Math.max(time, lineSpans[page]), page), PAD)
      const glow = c.createLinearGradient(x - 14, 0, x, 0)
      glow.addColorStop(0, 'rgba(127,227,255,0)')
      glow.addColorStop(1, 'rgba(127,227,255,0.16)')
      c.fillStyle = glow
      c.fillRect(x - 14, 0, 14, height)
      c.fillStyle = '#9fe9ff'
      c.fillRect(x - 1, 0, 2, height)
      if (shownNow !== null) {
        const y = yOf(shownNow)
        c.fillStyle = '#ffffff'
        c.beginPath()
        c.moveTo(x + 3, y)
        c.lineTo(x + 13, y - 6)
        c.lineTo(x + 13, y + 6)
        c.fill()
      }
    } else if (state.voice === 'steer' && !state.done) {
      const y = yOf(state.steer)
      c.fillStyle = '#ffffff'
      c.beginPath()
      c.moveTo(PAD - 12, y - 6)
      c.lineTo(PAD - 2, y)
      c.lineTo(PAD - 12, y + 6)
      c.fill()
    }
  }

  // ---- one moment of the song
  let shownNow = null
  function sungNow(time, note) {
    if (state.voice === 'steer') return state.steer
    if (state.voice === 'mic') {
      const hz = mic?.pitch()
      if (!hz) return null
      const midi = midiFromHz(hz)
      if (!note) return midi
      // In whatever octave it is sung.
      const target = note.p + state.key
      return midi + 12 * Math.round((target - midi) / 12)
    }
    if (!note) return null
    const mine = plan[note.index]
    const into = time - note.t - mine.late
    if (into < 0) return null
    let midi = note.p + state.key + mine.off
    if (mine.scoop) midi -= 1.5 * (1 - Math.min(into / 0.16, 1))
    if (note.d > 0.9 && into > 0.3) midi += Math.sin((into - 0.3) * 2 * Math.PI * 5.6) * 0.36 * Math.min((into - 0.3) / 0.2, 1)
    return midi
  }

  function step(dt) {
    const before = state.at
    state.at += dt
    const time = state.at
    // Sound the notes and the bass as their moments pass.
    for (const note of notes) {
      if (note.index > run.sounded && note.t >= before && note.t < time) {
        run.sounded = note.index
        pluck(note.p + state.key, note.d * 0.96, 0.22, 'triangle')
      }
    }
    LINES.forEach((_, line) => {
      BASS[line].forEach(([beat, midi], index) => {
        const at = lineSpans[line] + beat * BEAT
        const id = line * 10 + index
        if (id > run.bass && at >= before && at < time) {
          run.bass = id
          pluck(midi + state.key, 1.6, 0.2, 'sine')
        }
      })
    })
    const note = notes.find((each) => time >= each.t && time < each.t + each.d) ?? null
    const sung = sungNow(time, note)
    shownNow = sung
    if (note) {
      const target = note.p + state.key
      const credit = judge(sung, target, state.mode)
      if (sung !== null) {
        const off = sung - target
        const shown = state.mode === 'easy' ? target + off * (1 - MAGNET * credit) : sung
        shownNow = shown
        run.samples.push({ t: time, note: note.index, rel: shown - target, raw: off, on: credit >= 0.5 })
      }
      run.held[note.index] += dt * credit
      run.last[note.index] = { at: time, credit }
      // Easy forgives a late start: what was missed in the first moments is given back.
      if (state.mode === 'easy' && credit > 0 && !run.forgiven[note.index] && time - note.t <= LATE_GRACE) {
        run.forgiven[note.index] = true
        const missed = Math.max(time - dt - note.t, 0)
        run.held[note.index] += missed * credit
        if (credit >= 0.5) for (let index = 0; index <= Math.floor((missed / note.d) * 24); index++) run.slots[note.index][Math.min(index, 23)] = 1
      }
      if (credit >= 0.5) {
        // Every slot of the bar that this moment covered, however long the moment was.
        const slot = (at) => Math.min(Math.max(Math.floor(((at - note.t) / note.d) * 24), 0), 23)
        for (let index = slot(time - dt); index <= slot(time); index++) run.slots[note.index][index] = 1
      }
    }
    // Notes that have just ended are summed up: the combo, and anything worth a badge.
    for (const each of notes) {
      if (each.index <= run.judged || time < each.t + each.d) continue
      run.judged = each.index
      const tail = run.last[each.index]
      if (tail) run.held[each.index] = Math.min(run.held[each.index] + Math.max(each.t + each.d - tail.at, 0) * tail.credit, each.d)
      const share = run.held[each.index] / each.d
      if (share >= 0.5) {
        run.hit++
        run.combo++
        run.best = Math.max(run.best, run.combo)
      } else run.combo = 0
      spot(each, share)
    }
    for (const word of words) {
      const filled = Math.round(Math.min(Math.max((time - word.from) / (word.to - word.from), 0), 1) * 100)
      if (filled !== word.shown) {
        word.shown = filled
        word.span.style.setProperty('--p', filled + '%')
      }
    }
    showLyrics(time)
    $('n-combo').textContent = run.combo
    if (time >= END) finish()
  }

  /** Each row shows its line until that line is sung, then the one after next; the line being sung is at full strength. */
  function showLyrics(time) {
    let current = 0
    lyrics.forEach((lyric, index) => {
      if (time >= lyric.from) current = index
    })
    lyrics.forEach((lyric, index) => {
      const later = lyrics[index + 2]
      const earlier = lyrics[index - 2]
      const turn = earlier ? time >= lyrics[index - 1].from : !later || time < lyrics[index + 1].from
      lyric.el.hidden = !turn
      lyric.el.classList.toggle('waiting', index !== current)
    })
  }

  /** Looks over a note that has ended for a scoop, vibrato or a long tone. */
  function spot(note, share) {
    const mine = run.samples.filter((sample) => sample.note === note.index)
    if (mine.length < 4) return
    const found = (kind, colour, at) => {
      run.counts[kind]++
      run.badges.push({ note: note.index, kind, colour, at })
      const chip = root.querySelector('.chip.' + kind)
      chip.querySelector('b').textContent = run.counts[kind]
      chip.classList.remove('lit')
      void chip.offsetWidth
      chip.classList.add('lit')
    }
    // Scoop: sliding up into the note.
    const first = mine[0]
    const soon = mine.find((sample) => sample.t - first.t > 0.1 && sample.t - first.t < 0.3)
    if (share >= 0.5 && first.raw < -0.9 && soon && Math.abs(soon.raw) < 0.5) found('scoop', '#5cc8ff', 0.08)
    if (note.d < 0.9) return
    if (share >= 0.85) found('long', '#ff7d97', 0.9)
    // Vibrato: the pitch swinging evenly either side of where it sits.
    const body = mine.filter((sample) => sample.t - note.t > 0.3)
    if (body.length < 8) return
    const mean = body.reduce((sum, sample) => sum + sample.raw, 0) / body.length
    let crossings = 0
    let reach = 0
    for (let index = 1; index < body.length; index++) {
      const a = body[index - 1].raw - mean
      const b = body[index].raw - mean
      if (a * b < 0) crossings++
      reach = Math.max(reach, Math.abs(b))
    }
    if (share >= 0.5 && crossings >= 4 && reach > 0.12 && reach < 1.3) found('vibrato', '#ffcf3a', 0.55)
  }

  // ---- the results
  let spinning = 0
  function finish() {
    state.playing = false
    state.done = true
    setPlayButton()
    const held = run.held.reduce((sum, seconds) => sum + seconds, 0)
    const score = Math.min((held / total) * 100, 100)
    const text = score.toFixed(3)
    const me = state.voice === 'auto' ? 'Pretend singer' : 'You'
    const board = [...BOARD, { name: me, score, you: true }].sort((a, b) => b.score - a.score)
    const place = board.findIndex((entry) => entry.you)
    $('board').replaceChildren(
      ...board.map((entry, index) => {
        const row = document.createElement('li')
        if (entry.you) row.classList.add('you')
        if (index === 0) row.classList.add('top')
        for (const cell of [index === 0 ? '★' : index + 1, entry.name, entry.score.toFixed(3)]) {
          const span = document.createElement('span')
          span.textContent = cell
          row.append(span)
        }
        return row
      }),
    )
    $('result-banner').textContent = place === 0 ? `★ New Song Star: beat Alex's 91.337` : place === 1 ? 'Second on the board. Alex keeps the star.' : 'Third on the board. Have another go.'
    $('r-notes').textContent = `${run.hit} of ${notes.length}`
    $('r-combo').textContent = run.best
    const spotted = Object.entries(run.counts).filter(([, count]) => count)
    $('r-tech').textContent = spotted.length ? spotted.map(([kind, count]) => `${count} ${kind === 'long' ? 'long tone' : kind}`).join(', ') : 'none this time'
    $('score-said').textContent = `${text} points`
    $('result').hidden = false
    $('pitch-hint').hidden = true
    reveal(text)
    draw()
    $('again').focus({ preventScroll: true })
  }
  /** The digits spin, then lock one at a time from the left. */
  function reveal(text) {
    const holder = $('digits')
    const spans = [...text].map((char, index) => {
      const span = document.createElement('span')
      span.textContent = char
      if (index > text.indexOf('.')) span.classList.add('small')
      return span
    })
    holder.replaceChildren(...spans)
    clearInterval(spinning)
    if (still) return
    const began = performance.now()
    const digits = spans.filter((span) => span.textContent !== '.')
    spinning = setInterval(() => {
      const locked = Math.floor((performance.now() - began - 500) / 240)
      digits.forEach((span, index) => {
        const final = [...text].filter((char) => char !== '.')[index]
        if (index <= locked) {
          if (!span.classList.contains('locked')) {
            span.textContent = final
            span.classList.add('locked')
          }
        } else span.textContent = Math.floor(Math.random() * 10)
      })
      if (locked >= digits.length - 1) clearInterval(spinning)
    }, 50)
  }

  // ---- the controls
  const say = (text) => {
    // "Label: the rest" with the label in bold.
    const cut = text.indexOf(':') + 1
    const label = document.createElement('b')
    label.textContent = text.slice(0, cut)
    $('stage-say').replaceChildren(label, text.slice(cut))
  }
  const HINTS = { auto: '', steer: 'Move up and down here, or press ↑ ↓', mic: 'Sing: any octave counts' }
  function setHint() {
    const hint = $('pitch-hint')
    const text = !state.playing && state.at === 0 && state.voice === 'auto' ? 'Press play' : HINTS[state.voice]
    hint.textContent = text
    hint.hidden = !text || state.done
  }
  function setPlayButton() {
    $('play').setAttribute('aria-pressed', String(state.playing))
    $('play-text').textContent = state.playing ? 'Pause' : state.at > 0 && !state.done ? 'Carry on' : 'Play'
  }
  function restart() {
    clearInterval(spinning)
    state.at = 0
    state.done = false
    run = freshRun()
    shownNow = null
    for (const word of words) {
      word.shown = -1
      word.span.style.setProperty('--p', '0%')
    }
    for (const kind of ['combo', 'vibrato', 'scoop', 'long']) $('n-' + kind).textContent = 0
    root.querySelectorAll('.chip.lit').forEach((chip) => chip.classList.remove('lit'))
    showLyrics(0)
    $('result').hidden = true
    setHint()
    setPlayButton()
    draw()
  }
  function play() {
    if (state.done) restart()
    ensureAudio()
    void audio?.resume()
    state.playing = true
    last = performance.now()
    setPlayButton()
    setHint()
    requestAnimationFrame(tick)
  }
  function pause() {
    state.playing = false
    setPlayButton()
  }
  function setVoice(voice) {
    if (state.voice === 'mic' && voice !== 'mic') closeMic()
    state.voice = voice
    panel.classList.toggle('steering', voice === 'steer')
    panel.style.touchAction = voice === 'steer' ? 'none' : 'auto'
    panel.style.cursor = voice === 'steer' ? 'ns-resize' : 'default'
    if (voice === 'auto') say('Watch: a pretend singer follows the melody, a little off here and there, as a person would be.')
    if (voice === 'steer') say('Steer: you are the voice. Move the pointer up and down over the melody, drag on a touch screen, or use the up and down arrow keys, and keep the triangle on the bars.')
    if (voice === 'mic') void openMic()
    setHint()
    draw()
  }
  function setSteer(midi) {
    state.steer = Math.min(Math.max(midi, LOW), HIGH)
    panel.setAttribute('aria-valuenow', String(Math.round(state.steer)))
    panel.setAttribute('aria-valuetext', noteName(state.steer))
    if (!state.playing) draw()
  }

  $('play').addEventListener('click', () => (state.playing ? pause() : play()))
  $('restart').addEventListener('click', () => {
    const was = state.playing
    restart()
    if (was) play()
  })
  $('again').addEventListener('click', () => {
    restart()
    play()
    $('play').focus({ preventScroll: true })
  })
  root.querySelectorAll('input[name=voice]').forEach((input) => input.addEventListener('change', () => setVoice(input.value)))
  root.querySelectorAll('input[name=mode]').forEach((input) =>
    input.addEventListener('change', () => {
      state.mode = input.value
      const chip = $('mode-chip')
      chip.textContent = input.value === 'easy' ? 'Easy' : 'Hard'
      chip.classList.toggle('hard', input.value === 'hard')
      say(
        input.value === 'easy'
          ? 'Easy: close to the note counts, and the line snaps onto it. The pale band round each bar shows how close is close enough.'
          : 'Hard: you have to be within one semitone, and the line shows exactly what was sung. See how narrow the band has become.',
      )
      if (!state.playing) draw()
    }),
  )
  const setKey = (key, quiet) => {
    state.key = Math.min(Math.max(key, -6), 6)
    $('key-out').textContent = 'Key ' + (state.key > 0 ? '+' + state.key : state.key < 0 ? '−' + -state.key : '0')
    $('key-down').disabled = state.key <= -6
    $('key-up').disabled = state.key >= 6
    if (state.playing) return
    draw()
    if (quiet) return
    // The new key's first note, so the change can be heard as well as seen.
    ensureAudio()
    void audio?.resume()
    pluck(64 + state.key, 0.5, 0.22, 'triangle')
  }
  $('key-down').addEventListener('click', () => setKey(state.key - 1))
  $('key-up').addEventListener('click', () => setKey(state.key + 1))
  $('sound').addEventListener('click', () => {
    state.sound = !state.sound
    $('sound').setAttribute('aria-pressed', String(state.sound))
    $('sound').setAttribute('aria-label', state.sound ? 'Sound is on' : 'Sound is off')
    if (master) master.gain.value = state.sound ? 0.5 : 0
  })

  // Steering: the pointer's height over the panel, or the arrow keys.
  const steerTo = (event) => setSteer(midiAt(event.clientY - panel.getBoundingClientRect().top))
  const takeOver = () => {
    if (state.voice === 'steer') return
    root.querySelector('input[name=voice][value=steer]').checked = true
    setVoice('steer')
  }
  panel.addEventListener('pointerdown', (event) => {
    if (state.voice === 'mic') return
    takeOver()
    steerTo(event)
    panel.setPointerCapture?.(event.pointerId)
  })
  panel.addEventListener('pointermove', (event) => {
    if (state.voice === 'steer') steerTo(event)
  })
  panel.addEventListener('keydown', (event) => {
    const steps = { ArrowUp: 1, ArrowDown: -1, PageUp: 12, PageDown: -12 }[event.key]
    if (steps) {
      event.preventDefault()
      takeOver()
      setSteer(Math.round(state.steer) + steps)
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      state.playing ? pause() : play()
    }
  })

  let last = 0
  function tick(now) {
    if (!state.playing) return
    const dt = Math.min((now - last) / 1000, 0.1)
    last = now
    step(dt)
    draw()
    if (state.playing) requestAnimationFrame(tick)
  }
  // A page left in the background stops the song where it is.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.playing) pause()
  })

  new ResizeObserver(size).observe(panel)
  showLyrics(0)
  setKey(0, true)
  setHint()
  size()
}
