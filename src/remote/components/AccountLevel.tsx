import { useEffect, useState, type FormEvent } from 'react'
import { NICKNAME_LENGTH, type Provider } from '@shared/account'
import { leave, rename, signInPath } from '../lib/account'
import { useRemote } from '../remote'

const NAMES: Record<Provider, string> = { github: 'GitHub', google: 'Google', apple: 'Apple' }

/**
 * The Account part of the Settings screen. Shown only when this page came
 * from the relay and the relay offers a sign-in: on the home network there is
 * nowhere for a sign-in to come back to.
 */
export function AccountLevel() {
  const { t, party, account, setAccount, toast } = useRemote()
  const [nickname, setNickname] = useState(account?.account?.nickname ?? '')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const current = account?.account ?? null
  useEffect(() => setNickname(current?.nickname ?? ''), [current?.nickname])
  if (!party || !account?.providers.length) return null

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    const changed = await rename(nickname)
    setBusy(false)
    if (changed) setAccount({ ...account, account: changed })
    else toast(t('accountError'))
  }
  const go = async (how: 'signOut' | 'delete'): Promise<void> => {
    setBusy(true)
    const done = await leave(how)
    setBusy(false)
    if (!done) return toast(t('accountError'))
    setConfirming(false)
    setAccount({ ...account, account: null })
  }

  return (
    <div className="level">
      <div className="level-name">{t('account')}</div>
      {!current ? (
        <>
          <div className="level-row wrap">
            {account.providers.map((provider) => (
              <a className="key word" key={provider} href={signInPath(provider, party)}>
                {t('accountSignIn', { provider: NAMES[provider] })}
              </a>
            ))}
          </div>
          <p className="note">{t('accountHint')}</p>
        </>
      ) : (
        <>
          <p className="note">{t('accountSignedIn', { name: current.nickname })}</p>
          <form className="level-row wrap" onSubmit={(event) => void save(event)}>
            <input className="account-input" aria-label={t('accountNickname')} value={nickname} maxLength={NICKNAME_LENGTH} enterKeyHint="done" onChange={(event) => setNickname(event.target.value)} />
            <button className="key word" type="submit" disabled={busy || !nickname.trim() || nickname.trim() === current.nickname}>
              {t('accountSave')}
            </button>
          </form>
          {!confirming ? (
            <div className="level-row wrap">
              <button className="key word" disabled={busy} onClick={() => void go('signOut')}>
                {t('accountSignOut')}
              </button>
              <button className="key word" disabled={busy} onClick={() => setConfirming(true)}>
                {t('accountDelete')}
              </button>
            </div>
          ) : (
            <>
              <p className="note" role="alert">
                {t('accountDeleteConfirm')}
              </p>
              <div className="level-row wrap">
                <button className="key word main" disabled={busy} onClick={() => void go('delete')}>
                  {t('accountDeleteYes')}
                </button>
                <button className="key word" disabled={busy} onClick={() => setConfirming(false)}>
                  {t('accountKeep')}
                </button>
              </div>
            </>
          )}
        </>
      )}
      <p className="note">
        <a href="/privacy" target="_blank" rel="noreferrer">
          {t('accountPrivacy')}
        </a>
        {' · '}
        <a href="/terms" target="_blank" rel="noreferrer">
          {t('accountTerms')}
        </a>
      </p>
    </div>
  )
}
