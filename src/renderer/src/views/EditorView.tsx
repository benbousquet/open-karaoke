import { addLine, deleteLines, deleteNotes, mergeLines, moveLines, moveNotes, notesBetween, retimeLine, sameEdit, splitLine, trimLine, writeLine, type SongEdit } from '@shared/edit'
import { t } from '@shared/i18n'
import { midiName } from '@shared/pitch'
import { annotate } from '@shared/readings'
import { formatDuration, type LoadedSong, type LyricLine } from '@shared/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ShareChart } from './ShareChart'
import type { Attempt } from '../App'
import { followOutput } from '../audio/output'
import { SongPlayer } from '../audio/player'
import { CloseIcon, PlusIcon } from '../icons'

interface Props {
  songId: string
  attempt: Attempt
  onNotice(message: string): void
  onClose(): void
}

/** What is selected: one lyric line, or some notes (indices into the edit). */
type Selection = { kind: 'line'; index: number } | { kind: 'notes'; indices: number[] } | null

/** How the timeline is laid out, top to bottom, in pixels. */
const RULER = 22
const LYRICS = 58
/** How close to a block's end counts as taking hold of the end, in pixels. */
const EDGE = 7
const NUDGE = 0.05

const textOf = (line: LyricLine) => line.words.map((word) => word.text).join('')
const clock = (seconds: number) => `${formatDuration(seconds)}.${String(Math.floor((seconds % 1) * 10))}`

export function EditorView({ songId, attempt, onNotice, onClose }: Props) {
  const [song, setSong] = useState<LoadedSong | null>(null)
  const [edit, setEdit] = useState<SongEdit | null>(null)
  const saved = useRef<SongEdit | null>(null)
  const past = useRef<SongEdit[]>([])
  const future = useRef<SongEdit[]>([])
  const [selection, setSelection] = useState<Selection>(null)
  const [playing, setPlaying] = useState(false)
  const [zoom, setZoom] = useState(90) // pixels per second
  const [saving, setSaving] = useState(false)
  const [closing, setClosing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const stopSharing = useCallback(() => setSharing(false), [])
  const [, setTick] = useState(0)

  const canvas = useRef<HTMLCanvasElement>(null)
  const player = useRef<SongPlayer | null>(null)
  const scroll = useRef(0) // the time at the left edge
  const live = useRef({ edit, selection, zoom })
  // What a drag in progress would make of the song: drawn, but not yet a step to undo.
  const preview = useRef<SongEdit | null>(null)
  live.current = { edit: preview.current ?? edit, selection, zoom }

  // ---- open the song
  useEffect(() => {
    let context: AudioContext | null = null
    let unfollow = () => undefined as void
    let cancelled = false
    void attempt(() => window.utabako.openEditor(songId)).then(async (loaded) => {
      if (!loaded || cancelled) return cancelled ? undefined : onClose()
      const start: SongEdit = { lines: loaded.lyrics.lines, notes: loaded.melody.notes, span: loaded.manifest.span ?? null }
      saved.current = start
      setSong(loaded)
      setEdit(start)
      context = new AudioContext()
      unfollow = followOutput(context)
      const opened = await SongPlayer.load(context, loaded.media)
      if (cancelled) return opened.dispose()
      // The original singer is what lyrics and notes are timed against: heard clearly here.
      opened.setBackingVolume(0.55)
      opened.setGuideVolume(0.9)
      opened.onEnded = () => setPlaying(false)
      player.current = opened
      scroll.current = Math.max((start.lines[0]?.start ?? 0) - 3, 0)
    })
    return () => {
      cancelled = true
      player.current?.dispose()
      player.current = null
      unfollow()
      void context?.close()
    }
  }, [songId, attempt, onClose])

  const changed = edit != null && saved.current != null && !sameEdit(edit, saved.current)

  /** Make a change: it becomes the song, and the song before it can be gone back to. */
  const commit = useCallback((next: SongEdit, select?: Selection) => {
    setEdit((now) => {
      if (!now || sameEdit(now, next)) return now
      past.current.push(now)
      if (past.current.length > 200) past.current.shift()
      future.current = []
      return next
    })
    if (select !== undefined) setSelection(select)
  }, [])
  const undo = useCallback(() => {
    setEdit((now) => {
      const before = past.current.pop()
      if (!now || !before) return now
      future.current.push(now)
      return before
    })
    setSelection(null)
  }, [])
  const redo = useCallback(() => {
    setEdit((now) => {
      const after = future.current.pop()
      if (!now || !after) return now
      past.current.push(now)
      return after
    })
    setSelection(null)
  }, [])

  const time = () => player.current?.time ?? 0
  const toggle = useCallback(() => {
    const current = player.current
    if (!current) return
    if (current.playing) current.pause()
    else current.play()
    setPlaying(current.playing)
  }, [])
  const seek = useCallback((seconds: number) => {
    player.current?.seek(Math.max(seconds, 0))
    setTick((count) => count + 1)
  }, [])

  const save = useCallback(async () => {
    if (!edit || saving) return
    setSaving(true)
    const done = await attempt(async () => {
      await window.utabako.saveEdit(songId, edit)
      return true
    })
    setSaving(false)
    if (done) {
      saved.current = edit
      onNotice(t('editor.saved'))
      setTick((count) => count + 1)
    }
  }, [attempt, edit, onNotice, saving, songId])

  const leave = useCallback(() => (changed ? setClosing(true) : onClose()), [changed, onClose])

  // ---- what is selected, and the changes offered for it
  const selectedLine = selection?.kind === 'line' && edit ? edit.lines[selection.index] : undefined
  const selectedNotes = selection?.kind === 'notes' ? selection.indices : []
  const nudge = useCallback(
    (seconds: number, semitones = 0) => {
      const { edit: now, selection: chosen } = live.current
      if (!now || !chosen) return
      if (chosen.kind === 'line') {
        if (!seconds) return
        const moved = moveLines(now, [chosen.index], seconds)
        const line = now.lines[chosen.index]
        commit(moved, { kind: 'line', index: moved.lines.findIndex((each) => Math.abs(each.start - Math.max(line.start + seconds, 0)) < 1e-6 && textOf(each) === textOf(line)) })
      } else {
        const moved = moveNotes(now, chosen.indices, { seconds, semitones })
        // Notes keep their order unless one passes another; the selection follows by place.
        const picked = new Set(chosen.indices.map((index) => `${Math.max(now.notes[index].t + seconds, 0).toFixed(3)}/${Math.min(Math.max(now.notes[index].p + semitones, 0), 127)}`))
        commit(moved, { kind: 'notes', indices: moved.notes.flatMap((note, index) => (picked.has(`${note.t.toFixed(3)}/${note.p}`) ? [index] : [])) })
      }
    },
    [commit],
  )
  const remove = useCallback(() => {
    const { edit: now, selection: chosen } = live.current
    if (!now || !chosen) return
    commit(chosen.kind === 'line' ? deleteLines(now, [chosen.index]) : deleteNotes(now, chosen.indices), null)
  }, [commit])

  // ---- keys
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLInputElement
      const command = event.metaKey || event.ctrlKey
      if (command && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
      } else if (command && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      } else if (typing) return
      else if (event.code === 'Space') {
        event.preventDefault()
        toggle()
      } else if (event.key === 'Escape') {
        if (live.current.selection) setSelection(null)
        else leave()
      } else if (event.key === 'Delete' || event.key === 'Backspace') remove()
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        const step = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.5 : NUDGE)
        if (live.current.selection) nudge(step)
        else seek(time() + step * 20)
      } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && live.current.selection?.kind === 'notes') {
        event.preventDefault()
        nudge(0, (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1))
      }
    }
    // Before the app's other key handlers: the editor is on top.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [leave, nudge, redo, remove, save, seek, toggle, undo])

  // ---- the timeline
  const range = useMemo(() => {
    const pitches = (edit?.notes ?? []).map((note) => note.p)
    return pitches.length ? { low: Math.min(...pitches) - 2, high: Math.max(...pitches) + 2 } : { low: 48, high: 72 }
  }, [edit])
  const rangeNow = useRef(range)
  rangeNow.current = range

  useEffect(() => {
    const element = canvas.current
    if (!element || !song) return
    const c = element.getContext('2d')!
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const { edit: now, selection: chosen, zoom: scale } = live.current
      if (!now) return
      const ratio = window.devicePixelRatio || 1
      const width = element.clientWidth
      const height = element.clientHeight
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio)
        element.height = Math.round(height * ratio)
      }
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.clearRect(0, 0, width, height)
      const at = player.current?.time ?? 0
      // While it plays, the view keeps the playhead a third of the way across.
      if (player.current?.playing) scroll.current = Math.max(at - width / scale / 3, 0)
      const left = scroll.current
      const x = (seconds: number) => (seconds - left) * scale
      const { low, high } = rangeNow.current
      const lane = height - RULER - LYRICS
      const y = (pitch: number) => RULER + lane - ((pitch - low + 0.5) / (high - low + 1)) * lane
      const row = Math.max(Math.min(lane / (high - low + 1), 14), 4)
      const right = left + width / scale

      // The part of the recording that is not the song, greyed.
      if (now.span) {
        c.fillStyle = 'rgba(0,0,0,0.38)'
        if (x(now.span.start) > 0) c.fillRect(0, RULER, x(now.span.start), height - RULER)
        if (x(now.span.end) < width) c.fillRect(x(now.span.end), RULER, width - x(now.span.end), height - RULER)
      }
      // The ruler: a mark every second, a time every five.
      c.font = '500 10.5px system-ui'
      c.textBaseline = 'middle'
      c.textAlign = 'left'
      for (let second = Math.floor(left); second <= right; second++) {
        const five = second % 5 === 0
        c.fillStyle = `rgba(208,230,252,${five ? 0.4 : 0.16})`
        c.fillRect(x(second), five ? 0 : RULER - 6, 1, five ? RULER : 6)
        if (five) {
          c.fillStyle = 'rgba(208,230,252,0.6)'
          c.fillText(formatDuration(second), x(second) + 4, RULER / 2 - 1)
        }
      }
      c.fillStyle = 'rgba(208,230,252,0.1)'
      c.fillRect(0, RULER, width, 1)
      c.fillRect(0, height - LYRICS, width, 1)

      // Notes.
      const picked = chosen?.kind === 'notes' ? new Set(chosen.indices) : null
      now.notes.forEach((note, index) => {
        if (note.t + note.d < left || note.t > right) return
        c.fillStyle = picked?.has(index) ? '#ffcf3a' : 'rgba(184,217,251,0.75)'
        c.beginPath()
        c.roundRect(x(note.t), y(note.p) - row / 2, Math.max(note.d * scale - 1, 3), row, Math.min(row / 2, 4))
        c.fill()
      })
      // Lyric lines, as blocks with their words.
      c.font = '600 12.5px system-ui'
      now.lines.forEach((line, index) => {
        if (line.end < left || line.start > right) return
        const on = chosen?.kind === 'line' && chosen.index === index
        const top = height - LYRICS + 9
        const wide = Math.max((line.end - line.start) * scale, 4)
        c.fillStyle = on ? 'rgba(255,207,58,0.22)' : 'rgba(255,255,255,0.08)'
        c.strokeStyle = on ? '#ffcf3a' : 'rgba(208,230,252,0.3)'
        c.lineWidth = on ? 1.5 : 1
        c.beginPath()
        c.roundRect(x(line.start), top, wide, LYRICS - 18, 7)
        c.fill()
        c.stroke()
        c.save()
        c.beginPath()
        c.rect(x(line.start) + 6, top, wide - 10, LYRICS - 18)
        c.clip()
        c.fillStyle = on ? '#fff' : 'rgba(255,255,255,0.82)'
        c.fillText(textOf(line), Math.max(x(line.start), 0) + 8, top + (LYRICS - 18) / 2)
        c.restore()
      })
      // A box being dragged out to select notes.
      const box = band.current
      if (box) {
        c.fillStyle = 'rgba(255,207,58,0.12)'
        c.strokeStyle = 'rgba(255,207,58,0.7)'
        c.lineWidth = 1
        c.fillRect(Math.min(box.x0, box.x1), RULER, Math.abs(box.x1 - box.x0), lane)
        c.strokeRect(Math.min(box.x0, box.x1), RULER, Math.abs(box.x1 - box.x0), lane)
      }
      // The playhead.
      c.fillStyle = '#53e0ff'
      c.fillRect(x(at) - 0.75, 0, 1.5, height)
      if (timeText.current) timeText.current.textContent = `${clock(at)} / ${formatDuration(player.current?.duration ?? song.manifest.duration)}`
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [song])

  const timeText = useRef<HTMLSpanElement>(null)
  const band = useRef<{ x0: number; x1: number } | null>(null)
  const drag = useRef<{ kind: 'line-move' | 'line-start' | 'line-end' | 'notes' | 'band' | 'seek'; x: number; y: number; from: SongEdit; index: number; indices: number[]; far: boolean } | null>(null)

  /** What is under a point of the timeline. */
  const hit = (px: number, py: number) => {
    const element = canvas.current!
    const { edit: now, zoom: scale } = live.current
    const height = element.clientHeight
    const seconds = scroll.current + px / scale
    if (!now || py < RULER) return { area: 'ruler' as const, seconds }
    if (py >= height - LYRICS) {
      const index = now.lines.findIndex((line) => seconds >= line.start - EDGE / scale && seconds <= line.end + EDGE / scale)
      if (index < 0) return { area: 'lyrics' as const, seconds }
      const line = now.lines[index]
      const edge = Math.abs(seconds - line.start) * scale <= EDGE ? ('start' as const) : Math.abs(seconds - line.end) * scale <= EDGE ? ('end' as const) : ('body' as const)
      return { area: 'line' as const, seconds, index, edge }
    }
    const { low, high } = rangeNow.current
    const lane = height - RULER - LYRICS
    const row = Math.max(Math.min(lane / (high - low + 1), 14), 4)
    const note = now.notes.findIndex((each) => {
      const top = RULER + lane - ((each.p - low + 0.5) / (high - low + 1)) * lane - row / 2
      return seconds >= each.t && seconds <= each.t + Math.max(each.d, 4 / scale) && py >= top - 3 && py <= top + row + 3
    })
    return note >= 0 ? { area: 'note' as const, seconds, index: note } : { area: 'notes' as const, seconds }
  }

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - box.left
    const py = event.clientY - box.top
    const now = live.current.edit
    if (!now) return
    const under = hit(px, py)
    event.currentTarget.setPointerCapture(event.pointerId)
    const base = { x: px, y: py, from: now, index: -1, indices: [] as number[], far: false }
    if (under.area === 'line') {
      setSelection({ kind: 'line', index: under.index })
      drag.current = { ...base, kind: under.edge === 'start' ? 'line-start' : under.edge === 'end' ? 'line-end' : 'line-move', index: under.index }
    } else if (under.area === 'note') {
      const already = live.current.selection?.kind === 'notes' ? live.current.selection.indices : []
      const indices = already.includes(under.index) ? already : event.shiftKey ? [...already, under.index] : [under.index]
      setSelection({ kind: 'notes', indices })
      drag.current = { ...base, kind: 'notes', indices }
    } else if (under.area === 'notes') {
      band.current = { x0: px, x1: px }
      drag.current = { ...base, kind: 'band' }
    } else {
      seek(under.seconds)
      drag.current = { ...base, kind: 'seek' }
    }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - box.left
    const py = event.clientY - box.top
    const held = drag.current
    const scale = live.current.zoom
    if (!held) {
      const under = live.current.edit ? hit(px, py) : null
      event.currentTarget.style.cursor = under?.area === 'line' ? (under.edge === 'body' ? 'grab' : 'ew-resize') : under?.area === 'note' ? 'grab' : under?.area === 'notes' ? 'crosshair' : 'pointer'
      return
    }
    if (!held.far && Math.hypot(px - held.x, py - held.y) < 3) return
    held.far = true
    const seconds = (px - held.x) / scale
    if (held.kind === 'seek') seek(scroll.current + px / scale)
    else if (held.kind === 'band') band.current = { x0: held.x, x1: px }
    else if (held.kind === 'line-move') preview.current = { ...held.from, lines: held.from.lines.map((line, index) => (index === held.index ? retimeLine(line, Math.max(line.start + seconds, 0), Math.max(line.start + seconds, 0) + line.end - line.start) : line)) }
    else if (held.kind === 'line-start') preview.current = trimLine(held.from, held.index, { start: held.from.lines[held.index].start + seconds })
    else if (held.kind === 'line-end') preview.current = trimLine(held.from, held.index, { end: held.from.lines[held.index].end + seconds })
    else if (held.kind === 'notes') {
      const { low, high } = rangeNow.current
      const lane = event.currentTarget.clientHeight - RULER - LYRICS
      const semitones = -Math.round(((py - held.y) / lane) * (high - low + 1))
      // Moved without re-sorting, so the selection still points at the same notes while they are held.
      const chosen = new Set(held.indices)
      preview.current = { ...held.from, notes: held.from.notes.map((note, index) => (chosen.has(index) ? { ...note, t: Math.max(note.t + seconds, 0), p: Math.min(Math.max(note.p + semitones, 0), 127) } : note)) }
    }
  }
  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const held = drag.current
    drag.current = null
    const result = preview.current
    preview.current = null
    if (!held) return
    const box = event.currentTarget.getBoundingClientRect()
    const scale = live.current.zoom
    if (held.kind === 'band') {
      const area = band.current
      band.current = null
      if (!held.far || !area) {
        // A plain click on open sky: go there, and let go of what was selected.
        seek(scroll.current + (event.clientX - box.left) / scale)
        return setSelection(null)
      }
      const from = scroll.current + Math.min(area.x0, area.x1) / scale
      const to = scroll.current + Math.max(area.x0, area.x1) / scale
      const indices = held.from.notes.flatMap((note, index) => (note.t + note.d >= from && note.t <= to ? [index] : []))
      return setSelection(indices.length ? { kind: 'notes', indices } : null)
    }
    if (!result || !held.far) return
    if (held.kind === 'notes') {
      const seconds = (event.clientX - box.left - held.x) / scale
      const lane = event.currentTarget.clientHeight - RULER - LYRICS
      const semitones = -Math.round(((event.clientY - box.top - held.y) / lane) * (rangeNow.current.high - rangeNow.current.low + 1))
      live.current = { ...live.current, edit: held.from, selection: { kind: 'notes', indices: held.indices } }
      return nudge(seconds, semitones)
    }
    const line = result.lines[held.index]
    const sorted = { ...result, lines: [...result.lines].sort((a, b) => a.start - b.start) }
    commit(sorted, { kind: 'line', index: sorted.lines.indexOf(line) })
  }
  const onWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey) setZoom((now) => Math.min(Math.max(now * Math.exp(-event.deltaY * 0.01), 20), 400))
    else scroll.current = Math.max(scroll.current + (event.deltaX + event.deltaY) / live.current.zoom, 0)
  }

  if (!song || !edit) {
    return (
      <div className="editor loading">
        <span className="spinner" />
      </div>
    )
  }

  const here = time()
  const select = (index: number) => {
    setSelection({ kind: 'line', index })
    seek(Math.max(edit.lines[index].start - 1, 0))
    scroll.current = Math.max(edit.lines[index].start - 3, 0)
  }
  const lineIndex = selection?.kind === 'line' ? selection.index : -1
  return (
    <div className="editor" role="dialog" aria-label={t('editor.title', { title: song.manifest.title })}>
      <header className="editor-head">
        <div className="editor-title">
          <h1>{t('editor.title', { title: song.manifest.title })}</h1>
          {changed && <span className="tag">{t('editor.unsaved')}</span>}
        </div>
        <button className="ghost" disabled={past.current.length === 0} onClick={undo}>
          {t('editor.undo')}
        </button>
        <button className="ghost" disabled={future.current.length === 0} onClick={redo}>
          {t('editor.redo')}
        </button>
        <button className="ghost" onClick={() => setSharing(true)}>
          {t('editor.share')}
        </button>
        <button className="primary" disabled={!changed || saving} onClick={() => void save()}>
          {t(saving ? 'editor.saving' : 'editor.save')}
        </button>
        <button className="icon quiet" aria-label={t('common.done')} title={t('common.done')} onClick={leave}>
          <CloseIcon />
        </button>
      </header>

      <canvas ref={canvas} className="editor-timeline" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel} />

      <div className="editor-transport">
        <button className="icon round" onClick={toggle} aria-label={t(playing ? 'stage.pause' : 'stage.resume')}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            {playing ? <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" /> : <path d="M4.5 2.4v11.2a.6.6 0 0 0 .92.5l8.6-5.6a.6.6 0 0 0 0-1l-8.6-5.6a.6.6 0 0 0-.92.5z" />}
          </svg>
        </button>
        <span ref={timeText} className="clock" />
        <span className="editor-keys">{t('editor.keys')}</span>
        <span className="spacer" />
        <button className="icon tool" aria-label={t('galaxy.zoomOut')} title={t('galaxy.zoomOut')} onClick={() => setZoom((now) => Math.max(now / 1.4, 20))}>
          <i className="minus" />
        </button>
        <button className="icon tool" aria-label={t('galaxy.zoomIn')} title={t('galaxy.zoomIn')} onClick={() => setZoom((now) => Math.min(now * 1.4, 400))}>
          <PlusIcon />
        </button>
      </div>

      <div className="editor-body">
        <section className="editor-lines" aria-label={t('editor.lines')}>
          <h2>{t('editor.lines')}</h2>
          <ol>
            {edit.lines.map((line, index) => (
              <li key={`${index}-${line.start}`}>
                <button aria-pressed={lineIndex === index} onClick={() => select(index)}>
                  <span>{clock(line.start)}</span>
                  {textOf(line)}
                </button>
              </li>
            ))}
          </ol>
        </section>

        <section className="editor-panel">
          {selectedLine && selection?.kind === 'line' && (
            <div className="editor-group">
              <h2>{t('editor.line')}</h2>
              <LineText key={`${selection.index}-${annotate(selectedLine)}`} text={annotate(selectedLine)} onChange={(text) => commit(writeLine(edit, selection.index, text))} />
              <p className="editor-hint">{t('editor.readingsHint')}</p>
              <div className="editor-row">
                <span>{t('editor.start')}</span>
                <b>{clock(selectedLine.start)}</b>
                <button className="secondary" onClick={() => commit(trimLine(edit, selection.index, { start: here }))}>
                  {t('editor.toPlayhead')}
                </button>
              </div>
              <div className="editor-row">
                <span>{t('editor.end')}</span>
                <b>{clock(selectedLine.end)}</b>
                <button className="secondary" onClick={() => commit(trimLine(edit, selection.index, { end: here }))}>
                  {t('editor.toPlayhead')}
                </button>
              </div>
              <div className="editor-row">
                <button className="secondary" onClick={() => nudge(-NUDGE)}>
                  {t('editor.earlier')}
                </button>
                <button className="secondary" onClick={() => nudge(NUDGE)}>
                  {t('editor.later')}
                </button>
                <button className="secondary" disabled={!(here > selectedLine.start && here < selectedLine.end)} onClick={() => commit(splitLine(edit, selection.index, here))}>
                  {t('editor.split')}
                </button>
                <button className="secondary" disabled={selection.index + 1 >= edit.lines.length} onClick={() => commit(mergeLines(edit, selection.index))}>
                  {t('editor.join')}
                </button>
                <button className="danger" onClick={remove}>
                  {t('editor.delete')}
                </button>
              </div>
            </div>
          )}

          {selectedNotes.length > 0 && (
            <div className="editor-group">
              <h2>{selectedNotes.length === 1 ? t('editor.notes.one', { note: midiName(edit.notes[selectedNotes[0]]?.p ?? 60) }) : t('editor.notes.many', { n: selectedNotes.length })}</h2>
              <div className="editor-row">
                <button className="secondary" onClick={() => nudge(0, 1)}>
                  {t('editor.higher')}
                </button>
                <button className="secondary" onClick={() => nudge(0, -1)}>
                  {t('editor.lower')}
                </button>
                <button className="secondary" onClick={() => nudge(0, 12)}>
                  {t('editor.octaveUp')}
                </button>
                <button className="secondary" onClick={() => nudge(0, -12)}>
                  {t('editor.octaveDown')}
                </button>
              </div>
              <div className="editor-row">
                <button className="secondary" onClick={() => nudge(-NUDGE)}>
                  {t('editor.earlier')}
                </button>
                <button className="secondary" onClick={() => nudge(NUDGE)}>
                  {t('editor.later')}
                </button>
                <button className="danger" onClick={remove}>
                  {t('editor.delete')}
                </button>
              </div>
            </div>
          )}

          {!selection && <p className="editor-hint">{t('editor.nothing')}</p>}

          <div className="editor-group">
            <h2>{t('editor.all')}</h2>
            <div className="editor-row">
              <button className="secondary" onClick={() => commit(moveLines(edit, 'all', -0.1), null)}>
                {t('editor.earlier')}
              </button>
              <button className="secondary" onClick={() => commit(moveLines(edit, 'all', 0.1), null)}>
                {t('editor.later')}
              </button>
              <button
                className="secondary"
                onClick={() => {
                  const next = addLine(edit, here, here + 3, t('editor.newLineText'))
                  commit(next, { kind: 'line', index: next.lines.findIndex((line) => Math.abs(line.start - here) < 0.001) })
                }}
              >
                {t('editor.newLine')}
              </button>
              <button
                className="secondary"
                disabled={notesBetween(edit.notes, 0, (edit.lines[0]?.start ?? 0) - 1).length + notesBetween(edit.notes, (edit.lines[edit.lines.length - 1]?.end ?? Infinity) + 1, Infinity).length === 0}
                onClick={() => {
                  const first = edit.lines[0]?.start ?? 0
                  const last = edit.lines[edit.lines.length - 1]?.end ?? Infinity
                  commit(deleteNotes(edit, [...notesBetween(edit.notes, 0, first - 1), ...notesBetween(edit.notes, last + 1, Infinity)]), null)
                }}
              >
                {t('editor.trimNotes')}
              </button>
            </div>
          </div>

          <div className="editor-group">
            <h2>{t('editor.song')}</h2>
            <p className="editor-hint">{edit.span ? t('editor.span', { from: clock(edit.span.start), to: clock(edit.span.end) }) : t('editor.spanAll')}</p>
            <div className="editor-row">
              <button className="secondary" onClick={() => commit({ ...edit, span: { start: here, end: Math.max(edit.span?.end ?? song.manifest.duration, here + 1) } })}>
                {t('editor.songStart')}
              </button>
              <button className="secondary" onClick={() => commit({ ...edit, span: { start: Math.min(edit.span?.start ?? 0, Math.max(here - 1, 0)), end: here } })}>
                {t('editor.songEnd')}
              </button>
              <button className="secondary" disabled={!edit.span} onClick={() => commit({ ...edit, span: null })}>
                {t('editor.songWhole')}
              </button>
            </div>
          </div>
        </section>
      </div>

      {sharing && <ShareChart songId={songId} unsaved={changed} onNotice={onNotice} onClose={stopSharing} />}

      {closing && (
        <div className="scrim" onClick={() => setClosing(false)}>
          <div className="dialog" role="alertdialog" aria-label={t('editor.unsaved')} onClick={(event) => event.stopPropagation()}>
            <h2>{t('editor.unsaved')}</h2>
            <p className="dialog-text">{t('editor.discardText')}</p>
            <div className="dialog-actions">
              <button className="ghost" onClick={() => setClosing(false)}>
                {t('common.cancel')}
              </button>
              <button className="danger" onClick={onClose}>
                {t('editor.discard')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  setClosing(false)
                  void save().then(onClose)
                }}
              >
                {t('editor.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** The words of a line, typed over and kept when the field is left or Return is pressed. */
function LineText({ text, onChange }: { text: string; onChange(text: string): void }) {
  const [value, setValue] = useState(text)
  const keep = () => value.trim() !== text.trim() && onChange(value)
  return <input type="text" value={value} aria-label={t('editor.words')} onChange={(event) => setValue(event.target.value)} onBlur={keep} onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()} />
}
