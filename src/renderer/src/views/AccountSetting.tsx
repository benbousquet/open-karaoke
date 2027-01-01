import { useEffect, useState } from 'react'
import { NICKNAME_LENGTH, type Provider } from '@shared/account'
import { t } from '@shared/i18n'
import type { AccountState } from '@shared/types'
import { PersonIcon } from '../icons'

/** The providers as people know them. Names, not words: they are the same in every language. */
const NAMES: Record<Provider, string> = { github: 'GitHub', google: 'Google', apple: 'Apple' }

/**
 * The Account section of Settings: sign in, and once signed in, the nickname,
 * sign out and delete.
 *
 * An account is only for publishing. Everything else in the app works without
 * one, and the section says so before offering anything. With Open Karaoke
 * cloud switched off the app does not contact its servers, so nothing here can
 * be done and the section only says so.
 */
export function AccountSetting({ cloud }: { cloud: boolean }) {
  const [state, setState] = useState<AccountState | null>(null)
  const [nickname, setNickname] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')

  useEffect(() => {
    // (`?.` because a window left open across an update may have an older bridge without these.)
    const stop = window.utabako.onAccount?.(setState)
    void window.utabako.getAccount?.().then(setState, () => undefined)
    return stop
    // Asked again when the cloud is switched back on.
  }, [cloud])
  const signedInAs = state?.account?.nickname
  useEffect(() => setNickname(signedInAs ?? ''), [signedInAs])

  /** Run one thing at a time, and say so if it did not work. */
  const run = async (what: () => Promise<boolean | void>, failed: string): Promise<void> => {
    setBusy(true)
    setSaid('')
    const ok = await what().catch(() => false)
    if (ok === false) setSaid(failed)
    setBusy(false)
  }

  if (!state) return null
  const { account } = state
  return (
    <section className="setting stacked">
      {/* In a row of its own, as the other sections' headings are: straight inside the column its text would be given a fixed height. */}
      <div className="setting-row">
        <div className="setting-text">
          <h2>
            <span className="setting-sign" aria-hidden="true">
              <PersonIcon />
            </span>
            {t('settings.account')}
          </h2>
          <p>{t('settings.accountHint')}</p>
        </div>
      </div>

      {!cloud ? (
        <p className="account-note">{t('settings.account.cloudOff')}</p>
      ) : (
        <>
      {!account && state.signingIn && (
        <div className="account-actions">
          <span role="status">{t('settings.account.waiting')}</span>
          <button className="secondary" onClick={() => void window.utabako.cancelSignIn()}>
            {t('settings.account.cancel')}
          </button>
        </div>
      )}

      {!account && !state.signingIn && (
        <div className="account-providers">
          {state.providers.length === 0 && <span className="account-note">{t('settings.account.unavailable')}</span>}
          {state.providers.map((provider) => (
            <button key={provider} className="secondary" disabled={busy} onClick={() => void run(() => window.utabako.signIn(provider, t('settings.account.landed')), t('settings.account.failed'))}>
              {t('settings.account.signInWith', { provider: NAMES[provider] })}
            </button>
          ))}
        </div>
      )}

      {account && (
        <>
          <p className="account-note">{t('settings.account.signedIn', { provider: NAMES[account.provider] })}</p>
          <form
            className="account-name"
            onSubmit={(event) => {
              event.preventDefault()
              void run(() => window.utabako.renameAccount(nickname), t('settings.account.error'))
            }}
          >
            <label htmlFor="account-nickname">{t('settings.account.nickname')}</label>
            <input id="account-nickname" value={nickname} maxLength={NICKNAME_LENGTH} aria-describedby="account-nickname-hint" onChange={(event) => setNickname(event.target.value)} />
            <button className="secondary" type="submit" disabled={busy || !nickname.trim() || nickname.trim() === account.nickname}>
              {t('settings.account.save')}
            </button>
          </form>
          <p className="account-note" id="account-nickname-hint">
            {t('settings.account.nicknameHint')}
          </p>
          {!confirming ? (
            <div className="account-actions">
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.utabako.signOut(), t('settings.account.error'))}>
                {t('settings.account.signOut')}
              </button>
              <button className="ghost" disabled={busy} onClick={() => setConfirming(true)}>
                {t('settings.account.delete')}
              </button>
            </div>
          ) : (
            <div className="account-actions" role="alertdialog" aria-label={t('settings.account.delete')}>
              <span>{t('settings.account.deleteConfirm')}</span>
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const gone = await window.utabako.deleteAccount()
                    if (gone) setConfirming(false)
                    return gone
                  }, t('settings.account.error'))
                }
              >
                {t('settings.account.deleteYes')}
              </button>
              <button className="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                {t('settings.account.cancel')}
              </button>
            </div>
          )}
        </>
      )}

      {!state.remembered && <p className="account-note">{t('settings.account.notKept')}</p>}
      <p className="account-note" role="status">
        {said}
      </p>
      <div className="account-links">
        <button onClick={() => void window.utabako.openPolicy('privacy')}>{t('settings.account.privacy')}</button>
        <button onClick={() => void window.utabako.openPolicy('terms')}>{t('settings.account.terms')}</button>
      </div>
        </>
      )}
    </section>
  )
}
