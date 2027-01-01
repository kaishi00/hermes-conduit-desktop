import { useEffect, useRef, useState } from 'react'
import { HeldButton } from './HeldButton'
import {
  type ConfigProfileDiscrepancy,
  type ConfigProfileScopeState
} from '../state/configProfile'

interface ConfigProfileBannerProps {
  state: ConfigProfileScopeState | null
  dismissed: boolean
  onDismiss: () => void
  onReapplyDefaults: (keys: string[]) => void
  onKeepDefaults: (keys: string[]) => void
  onCheckNow: () => void
  checking: boolean
}

export function ConfigProfileBanner({
  state,
  dismissed,
  onDismiss,
  onReapplyDefaults,
  onKeepDefaults,
  onCheckNow,
  checking
}: ConfigProfileBannerProps) {
  const [reviewOpen, setReviewOpen] = useState(false)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)

  const visibleDiscrepancies: ConfigProfileDiscrepancy[] = (state?.discrepancies ?? []).filter(d => d.action !== 'kept')
  const profile = state?.lastProfile ?? null

  useEffect(() => {
    if (!reviewOpen) return
    closeButtonRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setReviewOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [reviewOpen])

  if (!profile) return null

  const enforcedItems = (state?.discrepancies ?? []).filter(d => d.mode === 'enforced')
  const defaultItems = (state?.discrepancies ?? []).filter(d => d.mode === 'default')
  const openDefaultItems = defaultItems.filter(d => d.action !== 'kept')

  const showBanner = !dismissed && visibleDiscrepancies.length > 0
  const message =
    enforcedItems.length > 0 && openDefaultItems.length > 0
      ? `${profile.name} re-applied ${enforcedItems.length} managed setting${enforcedItems.length === 1 ? '' : 's'} and found ${openDefaultItems.length} default difference${openDefaultItems.length === 1 ? '' : 's'}.`
      : enforcedItems.length > 0
        ? `${profile.name} re-applied ${enforcedItems.length} managed setting${enforcedItems.length === 1 ? '' : 's'}.`
        : `${profile.name} has ${visibleDiscrepancies.length} setting difference${visibleDiscrepancies.length === 1 ? '' : 's'}.`

  return (
    <>
      {showBanner ? (
        <div className="banner" role="status" aria-label="Configuration profile notice">
          <span>{message}</span>
          <button type="button" className="primary" onClick={() => setReviewOpen(true)}>
            Review
          </button>
          <button type="button" className="secondary" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      ) : null}

      {reviewOpen ? (
        <div
          className="shortcuts-backdrop dialog-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Configuration profile"
          onClick={() => setReviewOpen(false)}
        >
          <div className="shortcuts-sheet conduit-dialog" onClick={e => e.stopPropagation()}>
            <h3>Configuration profile: {profile.name}</h3>
            <p className="muted">
              Version {profile.version}
              {profile.metadata.description ? ` — ${profile.metadata.description}` : ''}
            </p>

            {enforcedItems.length > 0 ? (
              <section>
                <h4>Enforced settings re-applied</h4>
                <ul>
                  {enforcedItems.map(item => (
                    <li key={`enforced:${item.key}`}>
                      <strong>{item.title}</strong>: {item.actualDisplay} → {item.expectedDisplay}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {defaultItems.length > 0 ? (
              <section>
                <h4>Differences from defaults</h4>
                <ul>
                  {defaultItems.map(item => (
                    <li key={`default:${item.key}`}>
                      <strong>{item.title}</strong>: {item.actualDisplay} → {item.expectedDisplay}{' '}
                      <button
                        type="button"
                        className="primary"
                        aria-label={`Re-apply default for ${item.title}`}
                        onClick={() => onReapplyDefaults([item.key])}
                      >
                        Re-apply default
                      </button>{' '}
                      {item.action !== 'kept' ? (
                        <button
                          type="button"
                          className="secondary"
                          aria-label={`Keep mine for ${item.title}`}
                          onClick={() => onKeepDefaults([item.key])}
                        >
                          Keep mine
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <div className="dialog-actions">
              <HeldButton type="button" className="secondary" held={checking} onClick={onCheckNow}>
                {checking ? 'Checking…' : 'Check profile now'}
              </HeldButton>
              <button
                ref={closeButtonRef}
                type="button"
                className="primary"
                onClick={() => {
                  setReviewOpen(false)
                  onDismiss()
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
