import { useState } from 'react'
import type { Standing } from '@shared/waitingRoom'
import { errorText } from '../lib/api'
import { atTheDoor, doorScreen } from '../lib/door'
import { useRemote } from '../remote'

/**
 * Shown over the remote while this phone is outside the party: waiting to be
 * let in, turned away, or asked to wait before asking again. It sits under the
 * name sheet, so a name can still be given: the host sees it at the door.
 */
export function DoorScreen({ standing, onAgain }: { standing: Standing | null; onAgain(): void }) {
  const { t } = useRemote()
  const screen = doorScreen(standing)
  if (!screen) return null
  return (
    <div className="door" role="status">
      <p className="door-title">{t(screen.words)}</p>
      {standing === 'waiting' && <p className="note">{t('doorWaitingHint')}</p>}
      {screen.again && (
        <button className="go" onClick={onAgain}>
          {t('doorAgain')}
        </button>
      )}
    </div>
  )
}

/**
 * For someone already in, when the host lets guests answer the door: who is
 * asking, and Let in or Turn away, so the host need not walk to the computer.
 */
export function DoorAnswer() {
  const { t, state, send, toast } = useRemote()
  const [busy, setBusy] = useState(false)
  const waiting = atTheDoor(state.door)
  if (waiting.length === 0) return null
  const [first] = waiting
  const answer = (letIn: boolean): void => {
    setBusy(true)
    // Someone else may have answered first: that is not worth a message.
    void send('POST', `door/${first.key}/${letIn ? 'in' : 'away'}`)
      .catch((error: unknown) => (errorText(error) === 'Already answered' ? undefined : toast(errorText(error))))
      .finally(() => setBusy(false))
  }
  return (
    <div className="door-answer" role="dialog" aria-label={t('doorWants', { name: first.name || t('doorSomeone') })}>
      <p>{t('doorWants', { name: first.name || t('doorSomeone') })}</p>
      <div className="door-answer-keys">
        <button disabled={busy} onClick={() => answer(false)}>
          {t('doorTurnAway')}
        </button>
        <button className="main" disabled={busy} onClick={() => answer(true)}>
          {t('doorLetIn')}
        </button>
      </div>
    </div>
  )
}
