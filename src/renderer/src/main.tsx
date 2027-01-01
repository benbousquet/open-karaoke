import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setSystem, systemOf } from '@shared/i18n'
import { App } from './App'
import { answerDirectLinks } from './directLink'
// First, so that nothing in the files after it can swallow these rules; its selectors are written to win over the general ones below.
import './watchParty.css'
import './styles.css'
import './covers.css'
import './practice.css'
import './door.css'
import './efficiency.css'
import './voiceFx.css'

// Before anything is drawn: some text names the Finder, the Recycle Bin and the like.
setSystem(systemOf(window.utabako.platform))

// Experimental: phones may send their microphone readings straight here (see directLink.ts).
answerDirectLinks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
