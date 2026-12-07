import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import type { InboxItem } from '../state/inbox'
import { Icon } from './icons'
import { PageLoading } from './PageLoading'

interface InboxProps {
  connected: boolean
  available: boolean
  unsupported: boolean
  loaded: boolean
  loadError: string | null
  items: InboxItem[]
  refreshing: boolean
  onRefresh: () => void
  onOpenItem: (item: InboxItem) => void
  onToggleRead: (item: InboxItem) => void
}

const relativeTimeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

function formatRelativeTime(unixSeconds: number, nowMs: number): string {
  if (!unixSeconds || unixSeconds <= 0) return ''
  const diffSec = Math.round((unixSeconds * 1000 - nowMs) / 1000)
  const abs = Math.abs(diffSec)
  if (abs < 60) return relativeTimeFormatter.format(0, 'minute')
  if (abs < 3600) return relativeTimeFormatter.format(Math.round(diffSec / 60), 'minute')
  if (abs < 86400) return relativeTimeFormatter.format(Math.round(diffSec / 3600), 'hour')
  return relativeTimeFormatter.format(Math.round(diffSec / 86400), 'day')
}

export function Inbox({
  connected,
  available,
  unsupported,
  loaded,
  loadError,
  items,
  refreshing,
  onRefresh,
  onOpenItem,
  onToggleRead
}: InboxProps) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <main className="needs inbox-section">
      <div className="needs-inner">
        <div className="pulse-head">
          <h1>{t('Inbox')}</h1>
          <span className="spacer" />
          <button
            className="iconbtn"
            aria-label={t('Refresh')}
            title={t('Refresh')}
            disabled={!connected || refreshing}
            onClick={onRefresh}
          >
            <Icon name="refresh" />
          </button>
        </div>

        {!connected && !loaded ? (
          <div className="empty">{t('Connect to Hermes to view your Inbox.')}</div>
        ) : unsupported ? (
          <div className="empty">{t('This Hermes doesn’t have an Inbox.')}</div>
        ) : !available && !loaded && !loadError ? (
          <PageLoading />
        ) : !loaded && loadError ? (
          <div className="empty">
            <p>{loadError}</p>
            <button className="btn" disabled={refreshing} onClick={onRefresh}>
              {t('Retry')}
            </button>
          </div>
        ) : !loaded ? (
          <PageLoading />
        ) : items.length === 0 ? (
          <div className="empty">
            <p>{t('Inbox is empty.')}</p>
            <p className="meta">{t('Scheduled jobs that deliver to Inbox appear here so you can catch up without cluttering Bot Chat.')}</p>
          </div>
        ) : (
          <ul className="inbox-list" role="list">
            {items.map(item => (
              <li key={item.sessionId} className={item.unread ? 'inbox-row unread' : 'inbox-row'}>
                <button className="inbox-row-main" onClick={() => onOpenItem(item)}>
                  <span className="inbox-dot" aria-hidden="true" />
                  <span className="inbox-row-body">
                    <span className="inbox-row-top">
                      <span className="inbox-row-title">{item.jobName}</span>
                      {item.running ? <span className="inbox-running-badge">{t('Running')}</span> : null}
                      <span className="inbox-row-time">{formatRelativeTime(item.deliveredAt, now)}</span>
                    </span>
                    <span className="inbox-row-preview">{item.preview || t('No preview')}</span>
                  </span>
                </button>
                <button
                  className="iconbtn inbox-read-toggle"
                  aria-label={item.unread ? t('Mark as Read') : t('Mark as Unread')}
                  title={item.unread ? t('Mark as Read') : t('Mark as Unread')}
                  onClick={e => {
                    e.stopPropagation()
                    onToggleRead(item)
                  }}
                >
                  {item.unread ? <Icon name="check" /> : <span className="inbox-unread-glyph" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  )
}
