import { useState } from 'react'
import { answered, publishTurn, shouldOffer, withAnswered } from '../lib/publish'
import { useRemote } from '../remote'

/**
 * After a signed-in phone's own turn: "You scored 87. Publish it?"
 * Says what is sent (a pitch trace, not sound) and sends nothing unless Publish is tapped.
 */
export function PublishOffer() {
  const { t, state, mine, account, send, toast } = useRemote()
  const [done, setDone] = useState(() => answered(localStorage.getItem('turnsAnswered')))
  const [busy, setBusy] = useState(false)
  const singer = account?.account ?? null
  const turn = state.turn
  if (!shouldOffer(turn, mine, singer != null, done) || !singer) return null

  const settle = (): void => {
    const next = withAnswered(done, turn.id)
    localStorage.setItem('turnsAnswered', JSON.stringify(next))
    setDone(next)
  }
  const publish = async (): Promise<void> => {
    setBusy(true)
    const score = await publishTurn(send, turn.id, singer.nickname)
    setBusy(false)
    settle()
    toast(score == null ? t('publishFailed') : t('publishDone', { score: Math.round(score) }))
  }

  return (
    <div className="publish-offer" role="dialog" aria-label={t('publishGo')}>
      <p>{t('publishAsk', { score: turn.score, name: singer.nickname })}</p>
      <p className="note">{t('publishWhat')}</p>
      <div className="level-row wrap">
        <button className="key word" disabled={busy} onClick={settle}>
          {t('publishNo')}
        </button>
        <button className="key word main" disabled={busy} onClick={() => void publish()}>
          {t('publishGo')}
        </button>
      </div>
    </div>
  )
}
