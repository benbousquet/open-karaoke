// Starts each part of the page. Every part stands alone: if one fails, the
// rest of the page still works, and all of it reads fine with no script at all.

import { startSky } from './sky.js'
import { startStage } from './stage.js'
import { startRemote } from './remote.js'

const $ = (id) => document.getElementById(id)
const attempt = (what, start) => {
  try {
    start()
  } catch (error) {
    console.error(what, error)
  }
}

attempt('sky', () => {
  const sky = startSky($('sky'), $('ground'))
  const button = $('gust')
  // With nothing moving there is no gust to send.
  if (sky.still) button.hidden = true
  else button.addEventListener('click', () => sky.gust())
})
attempt('stage', () => startStage($('stage')))
attempt('remote', () => startRemote($('phones')))

// ---- how it works: one drawing, five steps
attempt('how', () => {
  const scene = $('how-scene')
  const steps = [...$('steps').querySelectorAll('.step')]
  let timer = 0
  const show = (step) => {
    scene.dataset.step = step
    for (const each of steps) each.setAttribute('aria-pressed', String(each.dataset.step === String(step)))
  }
  const stop = () => clearInterval(timer)
  steps.forEach((button, index) => {
    button.addEventListener('click', () => {
      stop()
      show(button.dataset.step)
    })
    button.addEventListener('keydown', (event) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
      if (!by) return
      event.preventDefault()
      stop()
      const to = steps[(index + by + steps.length) % steps.length]
      to.focus()
      show(to.dataset.step)
    })
  })
  // The first time it comes into view it plays through once by itself, unless stillness was asked for.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const watcher = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return
      watcher.disconnect()
      timer = setInterval(() => {
        const next = Number(scene.dataset.step) + 1
        if (next > steps.length) return stop()
        show(next)
      }, 2600)
    },
    { threshold: 0.6 },
  )
  watcher.observe(scene)
})

// ---- the results' pages: Score, Voice, Song Stars
attempt('report', () => {
  const ALT = {
    results: 'The results screen: the score in gold digits, a six-corner chart shaped like a snowflake, and a banner saying New Song Star.',
    'voice-report': 'The voice report: a loudness curve, tone sliders, a flat-to-sharp spread and three remarks for next time.',
    'song-stars': "A song's board: each singer's best score, the Song Star at the top, and the latest runs.",
  }
  const tabs = [...$('report-tabs').querySelectorAll('[role=tab]')]
  const show = (tab) => {
    for (const each of tabs) {
      each.setAttribute('aria-selected', String(each === tab))
      each.tabIndex = each === tab ? 0 : -1
    }
    $('report-img').src = `media/${tab.dataset.shot}.webp`
    $('report-img').alt = ALT[tab.dataset.shot]
  }
  tabs.forEach((tab, index) => {
    tab.tabIndex = index === 0 ? 0 : -1
    tab.addEventListener('click', () => show(tab))
    tab.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
      if (!step) return
      const to = tabs[(index + step + tabs.length) % tabs.length]
      to.focus()
      show(to)
    })
  })
})

// ---- furigana on and off
attempt('furigana', () => {
  $('ruby-on').addEventListener('change', (event) => $('ruby-line').classList.toggle('plain', !event.target.checked))
})

// ---- the app's own words, in each of its languages (from src/shared/locales)
attempt('languages', () => {
  const LANGUAGES = [
    { code: 'en', name: 'English', words: ['Welcome', 'Songs', 'Up next', 'Queue', 'Sing now', 'Start singing'] },
    { code: 'ja', name: '日本語', words: ['ようこそ', '曲', '次の予約', '予約', '今すぐ歌う', '歌いはじめる'] },
    { code: 'es', name: 'Español', words: ['Te damos la bienvenida', 'Canciones', 'A continuación', 'A la cola', 'Cantar ahora', 'Empezar a cantar'] },
    { code: 'fr', name: 'Français', words: ['Bienvenue', 'Chansons', 'À suivre', 'Mettre en file', 'Chanter maintenant', 'Commencer à chanter'] },
    { code: 'tl', name: 'Tagalog', words: ['Maligayang pagdating', 'Mga kanta', 'Susunod', 'I-queue', 'Kantahin na', 'Simulan ang kantahan'] },
    { code: 'zh-Hans', name: '简体中文', words: ['欢迎', '歌曲', '接下来', '点歌', '马上唱', '开始演唱'] },
    { code: 'zh-Hant', name: '繁體中文', words: ['歡迎', '歌曲', '接下來', '點歌', '馬上唱', '開始演唱'] },
    { code: 'yue', name: '廣東話', words: ['歡迎', '歌曲', '跟住落嚟', '點歌', '即刻唱', '開始唱'] },
  ]
  const sample = $('lang-sample')
  const buttons = LANGUAGES.map((language) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'button small'
    button.textContent = language.name
    button.lang = language.code
    button.addEventListener('click', () => show(language))
    return button
  })
  const show = (language) => {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(LANGUAGES[index] === language)))
    sample.lang = language.code
    sample.replaceChildren(
      ...language.words.map((word, index) => {
        const span = document.createElement('span')
        span.textContent = word
        if (index >= 4) span.className = 'go'
        return span
      }),
    )
  }
  $('langs').append(...buttons)
  show(LANGUAGES[0])
})

// ---- a picture, larger
attempt('viewer', () => {
  const viewer = $('viewer')
  for (const button of document.querySelectorAll('.zoom')) {
    button.addEventListener('click', () => {
      const small = button.querySelector('img')
      $('viewer-img').src = button.dataset.full
      $('viewer-img').alt = small.alt
      $('viewer-cap').textContent = button.dataset.cap
      viewer.showModal()
    })
  }
  // A press on the dimmed page around the picture closes it.
  viewer.addEventListener('click', (event) => {
    if (event.target === viewer) viewer.close()
  })
})

// ---- which download is this computer's
attempt('system', () => {
  const told = (navigator.userAgentData?.platform || navigator.platform || '') + ' ' + navigator.userAgent
  if (/Android|iPhone|iPad|iPod/i.test(told)) return
  const os = /Mac/i.test(told) ? 'mac' : /Win/i.test(told) ? 'win' : /Linux|X11/i.test(told) ? 'linux' : null
  if (os) document.querySelector(`#systems [data-os=${os}]`)?.classList.add('yours')
})
