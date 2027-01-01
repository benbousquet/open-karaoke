import { createRoot } from 'react-dom/client'
import { App, type Setup } from './App'
import { tokenFrom } from './lib/api'
import { clientId } from './lib/storage'
import { watchKeyFrom } from '@shared/watchParty'
import './styles.css'

// The words are written into the page by the computer as it serves it (see index.html).
// The address is /r/<token>; "#mic" on the end opens straight on the Microphone screen,
// which is how the plain page hands over to its secure copy. "#watch=<key>" is a watch
// party's link: the page then shows the host's screen above the remote (src/shared/watchParty.ts).
const toMic = location.hash === '#mic'
const setup: Setup = {
  words: globalThis.__WORDS__ ?? { en: {} },
  languages: globalThis.__LANGUAGES__ ?? [{ code: 'en', name: 'English', tag: 'en' }],
  guess: globalThis.__DEFAULT__ ?? 'en',
  token: tokenFrom(location.pathname),
  client: clientId(),
  screen: toMic ? 'mic' : 'songs',
  slid: toMic,
  watchKey: watchKeyFrom(location.hash),
}

createRoot(document.getElementById('root')!).render(<App setup={setup} />)
