import { useEffect, useRef, type FormEvent } from 'react'
import { savedSinger } from '../lib/storage'
import { useRemote } from '../remote'

/**
 * The sheet that asks who is singing. It slides up the first time the remote
 * is opened, when the name at the top is tapped, and when a song is added
 * before a name has been given.
 */
export function NameSheet({ open, onName }: { open: boolean; onName(name: string): void }) {
  const { t } = useRemote()
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const field = input.current
    if (!field) return
    if (!open) return field.blur()
    field.value = savedSinger()
    // Once the sheet has slid up: focusing sooner makes some phones jump the page.
    const timer = window.setTimeout(() => field.focus(), 250)
    return () => clearTimeout(timer)
  }, [open])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const name = input.current?.value.trim() ?? ''
    if (!name) return input.current?.focus()
    onName(name)
  }

  return (
    <form className="sheet" id="sheet" onSubmit={submit}>
      <div className="grabber" />
      <h2 id="sheet-title">{t('sheetTitle')}</h2>
      <p id="sheet-text">{t('sheetText')}</p>
      <input id="name-input" ref={input} maxLength={24} autoComplete="given-name" enterKeyHint="done" placeholder={t('name')} />
      <button className="go" type="submit" id="sheet-go">
        {t('go')}
      </button>
    </form>
  )
}
