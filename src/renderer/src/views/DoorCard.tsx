import { t } from '@shared/i18n'
import type { AppState } from '@shared/types'

/**
 * Someone at the door: shown over whatever is on screen (the singing screen
 * included), small and in a corner so that it does not cover the lyrics.
 * One request at a time, longest-waiting first; "Let everyone in" when there
 * are several, for the start of a party.
 */
export function DoorCard({ door }: { door: AppState['door'] }) {
  const waiting = door?.waiting ?? []
  if (!door?.ask || waiting.length === 0) return null
  const [first] = waiting
  return (
    <aside className="door-card" role="alertdialog" aria-label={t('door.wants', { name: first.name || t('door.someone') })}>
      <p className="door-card-name">{t('door.wants', { name: first.name || t('door.someone') })}</p>
      <div className="door-card-actions">
        <button className="ghost" onClick={() => void window.utabako.answerDoor?.(first.key, false)}>
          {t('door.turnAway')}
        </button>
        <button className="primary" onClick={() => void window.utabako.answerDoor?.(first.key, true)}>
          {t('door.letIn')}
        </button>
      </div>
      {waiting.length > 1 && (
        <button className="secondary door-card-all" onClick={() => void window.utabako.letEveryoneIn?.()}>
          {t('door.letAll', { n: waiting.length })}
        </button>
      )}
    </aside>
  )
}
