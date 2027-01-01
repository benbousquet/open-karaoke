// A pretend phone remote beside a pretend big screen: add a song on the phone
// and it lands in the queue on the screen, under your name and in your key.
// The songs are the traditional tunes the app's own pictures use.

const SONGS = [
  { id: 'greensleeves', title: 'Greensleeves', by: 'Traditional', tile: 'green', glyph: '✿' },
  { id: 'grace', title: 'Amazing Grace', by: 'John Newton', tile: 'blue', glyph: '☾' },
  { id: 'sakura', title: 'さくら さくら', by: '日本古謡', tile: 'pink', glyph: '❀' },
  { id: 'freude', title: 'Ode an die Freude', by: 'Ludwig van Beethoven', tile: 'red', glyph: '☀' },
  { id: 'syne', title: 'Auld Lang Syne', by: 'Robert Burns', tile: 'teal', glyph: '◎' },
  { id: 'twinkle', title: 'Twinkle, Twinkle, Little Star', by: 'Traditional', tile: 'violet', glyph: '★' },
]
const song = (id) => SONGS.find((each) => each.id === id)
/** How long the pretend song on the big screen lasts, in seconds. */
const LENGTH = 40
const keyText = (key) => 'Key ' + (key > 0 ? '+' + key : key < 0 ? '−' + -key : '0')

const make = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function startRemote(root) {
  const $ = (id) => root.querySelector('#' + id)
  const guest = $('guest')
  const name = () => guest.value.trim() || 'Guest'
  const state = {
    now: { song: 'twinkle', singer: 'Mika', key: 0 },
    queue: [
      { song: 'grace', singer: 'Alex', key: 0 },
      { song: 'syne', singer: 'Sam', key: -2 },
    ],
    paused: false,
    at: 0,
    fresh: null,
  }
  let banner = 0

  function announce(text) {
    const added = $('tv-added')
    added.textContent = text
    added.hidden = false
    // Restart its arrival each time.
    added.style.animation = 'none'
    void added.offsetWidth
    added.style.animation = ''
    clearTimeout(banner)
    banner = setTimeout(() => (added.hidden = true), 3200)
  }

  function paintPhone() {
    $('phone-now').textContent = state.now ? `${state.now.singer} with ${song(state.now.song).title}` : 'Nobody yet'
    $('r-pause').textContent = state.paused ? 'Carry on' : 'Pause'
    $('r-pause').setAttribute('aria-pressed', String(state.paused))
    $('r-pause').disabled = !state.now
    $('r-next').disabled = !state.now && !state.queue.length
    const list = $('phone-songs')
    const focused = document.activeElement?.dataset?.key
    list.replaceChildren(
      ...SONGS.map((each) => {
        const row = make('li')
        const tile = make('span', 'tile ' + each.tile, each.glyph)
        tile.setAttribute('aria-hidden', 'true')
        const text = make('div')
        text.append(make('div', 'name', each.title), make('div', 'by', each.by))
        const mine = state.queue.find((entry) => entry.mine && entry.song === each.id)
        const add = make('button', 'button add', mine ? '✓' : '+')
        add.type = 'button'
        add.dataset.key = 'add-' + each.id
        add.disabled = Boolean(mine)
        add.setAttribute('aria-label', mine ? `${each.title} is in the queue` : `Add ${each.title} to the queue`)
        add.addEventListener('click', () => {
          state.queue.push({ song: each.id, singer: name(), key: 0, mine: true })
          state.fresh = each.id
          announce(`${name()} added ${each.title}`)
          paint('key-down-' + each.id)
        })
        row.append(tile, text, add)
        if (mine) {
          const bar = make('div', 'mine')
          const step = (label, said, by, key) => {
            const button = make('button', 'button', label)
            button.type = 'button'
            button.dataset.key = key
            button.setAttribute('aria-label', `${said} for ${each.title}`)
            button.disabled = Math.abs(mine.key + by) > 6
            button.addEventListener('click', () => {
              mine.key += by
              paint(key)
            })
            return button
          }
          const out = make('output', '', keyText(mine.key))
          const remove = make('button', 'button remove', 'Remove')
          remove.type = 'button'
          remove.dataset.key = 'remove-' + each.id
          remove.setAttribute('aria-label', `Remove ${each.title} from the queue`)
          remove.addEventListener('click', () => {
            state.queue = state.queue.filter((entry) => entry !== mine)
            paint('add-' + each.id)
          })
          bar.append(step('♭', 'Key down', -1, 'key-down-' + each.id), out, step('♯', 'Key up', 1, 'key-up-' + each.id), remove)
          row.append(bar)
        }
        return row
      }),
    )
    return focused
  }

  function paintScreen() {
    const now = state.now && song(state.now.song)
    $('tv-tile').className = 'tile big ' + (now ? now.tile : '')
    $('tv-tile').textContent = now ? now.glyph : '♪'
    $('tv-state').textContent = !now ? 'Nothing playing' : state.paused ? 'Paused' : 'Now singing'
    $('tv-title').textContent = now ? now.title : 'Nobody’s waiting'
    $('tv-singer').textContent = now ? state.now.singer + (state.now.key ? ' · ' + keyText(state.now.key) : '') : 'Add a song from the phone.'
    $('tv-progress').style.width = (now ? (state.at / LENGTH) * 100 : 0) + '%'
    $('tv-count').textContent = state.queue.length
    $('tv-queue').replaceChildren(
      ...(state.queue.length
        ? state.queue.map((entry) => {
            const row = make('li', entry.mine && state.fresh === entry.song ? 'new' : '')
            const text = make('div')
            text.append(make('div', 't', song(entry.song).title), make('div', 's', entry.singer))
            row.append(make('span', 'badge', entry.singer.slice(0, 1).toUpperCase()), text, make('span', 'k', entry.key ? keyText(entry.key) : ''))
            return row
          })
        : [make('li', 'empty', 'The queue is empty.')]),
    )
    state.fresh = null
  }

  /** Repaints both, and puts the keyboard back on the control that was in use. */
  function paint(focus) {
    const was = paintPhone()
    paintScreen()
    const want = focus ?? was
    if (want) {
      const target = root.querySelector(`[data-key="${want}"]:not([disabled])`) ?? root.querySelector(`[data-key="${want.replace(/^key-(up|down)/, (all, way) => 'key-' + (way === 'up' ? 'down' : 'up'))}"]`)
      target?.focus({ preventScroll: true })
    }
  }

  function next() {
    const entry = state.queue.shift()
    state.now = entry ? { song: entry.song, singer: entry.singer, key: entry.key } : null
    state.at = 0
    state.paused = false
    paint()
  }

  $('r-pause').addEventListener('click', () => {
    state.paused = !state.paused
    paintPhone()
    paintScreen()
  })
  $('r-next').addEventListener('click', next)
  guest.addEventListener('input', () => {
    for (const entry of state.queue) if (entry.mine) entry.singer = name()
    paintScreen()
  })

  // The pretend song moves along only while this part of the page is on screen.
  let watching = false
  new IntersectionObserver(([entry]) => (watching = entry.isIntersecting)).observe(root)
  setInterval(() => {
    if (!watching || state.paused || !state.now || document.hidden) return
    state.at += 0.25
    if (state.at >= LENGTH) {
      if (state.queue.length) return next()
      state.at = LENGTH
    }
    $('tv-progress').style.width = (state.at / LENGTH) * 100 + '%'
  }, 250)

  paint()
}
