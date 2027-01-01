import { useEffect, useState, type FormEvent } from 'react'
import { MAX_KEY_SHIFT } from '@shared/types'
import { signed } from '../lib/format'
import { useRemote, type KeyQuestion } from '../remote'

/**
 * The sheet that asks which key to sing in: a step down, the key, a step up.
 * It starts from the key this singer used last time. `question` stays in
 * place while the sheet slides away, so its words do not vanish mid-slide.
 */
export function KeySheet({ question, onDone }: { question: KeyQuestion | null; onDone(key: number): void }) {
  const { t } = useRemote()
  const [key, setKey] = useState(0)
  useEffect(() => {
    if (question) setKey(question.key)
  }, [question])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    onDone(key)
  }

  return (
    <form className="sheet" id="key-sheet" onSubmit={submit}>
      <div className="grabber" />
      <h2 id="key-title">{question?.title}</h2>
      <p id="key-text">{t('keyText')}</p>
      <div className="level-name" id="key-label">
        {t('yourKey')}
      </div>
      <div className="level-row">
        <button className="key" type="button" id="key-down" disabled={key <= -MAX_KEY_SHIFT} onClick={() => setKey((current) => Math.max(current - 1, -MAX_KEY_SHIFT))}>
          −
        </button>
        <div className="key-readout" id="key-value">
          {key === 0 ? t('keyOriginal') : signed(key)}
        </div>
        <button className="key" type="button" id="key-up" disabled={key >= MAX_KEY_SHIFT} onClick={() => setKey((current) => Math.min(current + 1, MAX_KEY_SHIFT))}>
          +
        </button>
      </div>
      <button className="go" type="submit" id="key-go">
        {question?.confirm}
      </button>
    </form>
  )
}
