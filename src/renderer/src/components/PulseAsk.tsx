import { useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { PULSE, askBody, localInput, refusalText, tomorrowMorning } from '../state/pulse'

interface Props {
  /** Added: its remembered item's id (Forget takes it back) and when it comes up, epoch seconds. */
  onAdded: (id: number, at: number) => void
  onCancel: () => void
}

/**
 * The Pulse screen's Add, after the phone's +: something for Pulse to bring
 * up later, as "@pulse bring this up Friday" does in a chat (plugin
 * 0.227.0, notifier issue 1274). Pulse keeps it as one of its reminders and
 * brings it up then, with its card and a notification.
 */
export function PulseAsk({ onAdded, onCancel }: Props) {
  const [what, setWhat] = useState('')
  const [when, setWhen] = useState(() => tomorrowMorning())
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const body = askBody(what, when)

  const add = async () => {
    if (!body || sending) return
    setSending(true)
    setError(null)
    try {
      const answer = (await gateway.http('POST', `${PULSE}/asks`, body)) as { item?: { id?: unknown } } | null
      const id = answer?.item?.id
      if (typeof id !== 'number') throw new Error(t("Pulse didn't take that step."))
      onAdded(id, body.at)
    } catch (e) {
      setError(refusalText(e))
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      className="pulse-ask"
      onSubmit={e => {
        e.preventDefault()
        void add()
      }}
      onKeyDown={e => e.key === 'Escape' && onCancel()}
    >
      <input
        autoFocus
        maxLength={300}
        aria-label={t('What should Pulse bring up?')}
        placeholder={t('What should Pulse bring up?')}
        value={what}
        onChange={e => setWhat(e.target.value)}
      />
      <label className="pulse-ask-when">
        {t('Bring it up')}
        <input type="datetime-local" step={60} className="pset-time" min={localInput(new Date())} value={when} onChange={e => setWhen(e.target.value)} />
      </label>
      <div className="pulse-ask-actions">
        <button type="button" className="secondary" onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button type="submit" className="primary" disabled={!body || sending}>
          {t('Add')}
        </button>
      </div>
      <p className="meta">{t("Pulse reminds you then, with a card and a notification, unless it's done by then. You can also say @pulse in any chat.")}</p>
      {error ? <p className="model-note error" role="alert">{error}</p> : null}
    </form>
  )
}
