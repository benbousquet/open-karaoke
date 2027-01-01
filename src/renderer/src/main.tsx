import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setSystem, systemOf } from '@shared/i18n'
import { App } from './App'
import { answerDirectLinks } from './directLink'
import './styles.css'
import './covers.css'
import './practice.css'
import './efficiency.css'

// Before anything is drawn: some text names the Finder, the Recycle Bin and the like.
setSystem(systemOf(window.utabako.platform))

// Experimental: phones may send their microphone readings straight here (see directLink.ts).
answerDirectLinks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
