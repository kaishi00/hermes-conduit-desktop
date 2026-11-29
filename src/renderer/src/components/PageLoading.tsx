import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { useSlowWait } from '../state/slowWait'
import { Orb } from './Orb'

/** How long a read runs before the block shows, so a quick one never flashes it. */
export const PAGE_LOADING_DELAY_MS = 500

/**
 * A page, or a section of one, waiting on Hermes with nothing kept to show
 * yet (the Plugins hub and catalog take ten seconds or more on a large host,
 * desktop#444): a searching orb, Loading from Hermes…, and after a while
 * that it's taking longer than usual, over faint rows in the list's shape.
 * The words are the status a screen reader says; the orb and rows are
 * hidden from it.
 */
export function PageLoading({ rows = 3 }: { rows?: number }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), PAGE_LOADING_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  const slow = useSlowWait(true)
  if (!shown) return <div className="page-loading-wait" role="status" aria-label={t('Loading…')} />
  return (
    <div className="page-loading">
      <div className="page-loading-head" role="status">
        <Orb state="searching" size={32} />
        <div className="page-loading-words">
          <strong>{t('Loading from Hermes…')}</strong>
          {slow ? <span className="meta">{t('This is taking longer than usual.')}</span> : null}
        </div>
      </div>
      {rows > 0 ? (
        <div className="page-loading-rows" aria-hidden="true">
          {Array.from({ length: rows }, (_, i) => (
            <span key={i} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
