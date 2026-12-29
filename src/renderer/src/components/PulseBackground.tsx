import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { PULSE } from '../state/pulse'

type Props = {
  card: number
  profile: string
  revision: string
  owner: string
  label: string
  disabled: boolean
}

/** Mount one review per dashboard visit and card revision. Neither step sends
 * the prompt back to a host. Only explicit confirmation can create work. */
export function PulseBackground({ card, profile, revision, owner, label, disabled }: Props) {
  const [review, setReview] = useState<{ text: string; confirm: string } | null>(null)
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => request.current?.abort(), [])

  async function step(confirm?: string) {
    if (disabled || request.current) return
    const call = new AbortController()
    request.current = call
    setNote('')
    setPending(true)
    setReview(null)
    try {
      const status = await window.conduit.status()
      if (call.signal.aborted) return
      if (!status.url || status.phase !== 'open' || JSON.stringify([status.url, status.username, status.method]) !== owner) throw new Error()
      const result = await gateway.http<Record<string, unknown>>('POST',
        `${PULSE}/background?conduit_profile=${encodeURIComponent(profile)}`,
        { card, revision, ...(confirm ? { confirm } : {}) }, undefined, undefined, status.url)
      if (call.signal.aborted) return
      if (result.ok === true && typeof result.ref === 'string' && /^W[1-9]\d*$/.test(result.ref)) {
        setNote(t('Check Work for this task.') + ' ' + profile + ' · ' + result.ref)
      } else if (!confirm && result.ok === true && result.profile === profile && typeof result.text === 'string' && result.text.trim() &&
          typeof result.confirm === 'string' && /^[a-f0-9]{64}$/.test(result.confirm)) {
        setReview({ text: result.text, confirm: result.confirm })
      } else throw new Error()
    } catch {
      if (!call.signal.aborted) setNote(confirm
        ? t('Start unconfirmed. Check Work before doing this another way.')
        : t('Cannot review this task. Refresh Pulse and check that the bot has Work enabled.'))
    } finally {
      if (!call.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  return <div>
    {review ? <div role="group" aria-label={t('Background task')}>
      <strong>{label} · {profile}</strong>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{review.text}</p>
      <p className="meta">{t('Runs separately. Bot Chat can see the task without getting a message.')}</p>
      <div className="pulse-actions">
        <button className="secondary" onClick={() => setReview(null)}>{t('Cancel')}</button>
        <button className="primary" disabled={disabled} onClick={() => void step(review.confirm)}>{t('Start task')}</button>
      </div>
    </div> :
      <button data-pulse-background className="secondary" disabled={disabled || pending} onClick={() => void step()}>
        {label} · {t('Background task…')}
      </button>}
    {note && <p role="status">{note}</p>}
  </div>
}
