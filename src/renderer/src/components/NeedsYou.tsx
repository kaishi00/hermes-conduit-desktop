import type { PendingRequest } from '@shared/ipc'
import { timeLabel } from '../state/chats'
import { nativeApprovalAnswer, type NativeApprovalChoice, type WaitingRow } from '../state/needsYou'
import { keptGateway, shownHostHttp } from '../gateway'
import { WAITING_CHANGED } from '../state/lockAnswer'
import type { HostBadge, KeptWaitingRow } from '../state/keptHosts'
import { HostBadgeMark } from './CombinedDashboards'
import { Icon } from './icons'
import { RequestCard } from './RequestCard'
import { t } from '@shared/i18n'
import { useRef, useState } from 'react'
import { useListMotion } from '../state/listMotion'

interface Props {
  /** Requests this window holds: answered right here. */
  requests: PendingRequest[]
  /** Other chats' waits from the plugin's list: each opens its chat. */
  waiting: WaitingRow[]
  listAvailable: boolean
  titleFor: (sessionId: string) => string | undefined
  onOpen: (row: WaitingRow) => void
  /** Combined dashboards: the other hosts' waits, each with its host's badge; one opens by switching there. */
  otherWaiting?: KeptWaitingRow[]
  badgeFor?: (url: string) => HostBadge | null
  onOpenOther?: (row: KeptWaitingRow) => void
  onOpenLive: (sessionId: string) => void
  openLiveId: string | null
  shownHost: string
}

export function NeedsYou({ requests, waiting, listAvailable, titleFor, onOpen, otherWaiting = [], badgeFor, onOpenOther, onOpenLive, openLiveId, shownHost }: Props) {
  const empty = requests.length === 0 && waiting.length === 0 && otherWaiting.length === 0
  const rows: (WaitingRow | KeptWaitingRow)[] = [...waiting, ...otherWaiting].sort((a, b) => b.at - a.at)
  // A card eases in as it arrives and out once it's answered, and the rest glide to close the gap.
  const list = useRef<HTMLDivElement>(null)
  useListMotion(list, { enter: true, exit: true })
  return (
    <main className="needs">
      <div className="needs-inner" ref={list}>
        <h1>{t('Needs you')}</h1>
        <p className="needs-sub">{t('Approvals and questions Hermes is waiting on, in every chat.')}</p>
        {empty ? (
          <div className="needs-empty">
            <Icon name="check" />
            <span>{t('Nothing is waiting on you.')}</span>
            {!listAvailable ? (
              <span className="meta">
                {t('Chats you haven’t opened here show up once the Conduit plugin on your host is up to date.')}
              </span>
            ) : null}
          </div>
        ) : null}
        {requests.map(request => (
          <div key={request.id} data-motion-key={`request\n${request.id}`} className="needs-item">
            <RequestCard request={request} chatTitle={titleFor(request.sessionId)} />
            {request.sessionId === openLiveId ? (
              <button className="link" onClick={() => onOpenLive(request.sessionId)}>
                {t('Go to the chat')}
              </button>
            ) : null}
          </div>
        ))}
        {rows.map(row => {
          const badge = 'host' in row ? (badgeFor?.(row.host) ?? null) : null
          const key = `${'host' in row ? row.host : shownHost}\n${row.profile ?? ''}\n${row.id}`
          if (row.approval) return (
            <NativeApprovalCard key={key} row={row} shownHost={shownHost} badge={badge}
              onOpen={() => ('host' in row ? onOpenOther?.(row) : onOpen(row))} />
          )
          return (
          <button
            key={'host' in row ? `${row.host}\n${row.id}` : row.id}
            data-motion-key={'host' in row ? `row\n${row.host}\n${row.id}` : `row\n${row.id}`}
            className="needs-row"
            onClick={() => ('host' in row ? onOpenOther?.(row) : onOpen(row))}
          >
            <span className={`needs-kind ${row.kind}`}>
              <Icon name={row.kind === 'approval' ? 'code' : 'chats'} />
              {badge ? <HostBadgeMark badge={badge} /> : null}
            </span>
            <span className="needs-body">
              <span className="needs-top">
                <span className="needs-title">{row.title}</span>
                <span className="meta row-time">{timeLabel(row.at)}</span>
              </span>
              <span className="meta">
                {row.kind === 'approval'
                  ? t('Needs your OK: {summary}', { summary: row.summary })
                  : row.questions > 1
                    ? t('{count} questions: {summary}', { count: row.questions, summary: row.summary })
                    : t('Question: {summary}', { summary: row.summary })}
              </span>
            </span>
          </button>
          )
        })}
      </div>
    </main>
  )
}

function NativeApprovalCard({ row, shownHost, badge, onOpen }: {
  row: WaitingRow | KeptWaitingRow; shownHost: string; badge: HostBadge | null; onOpen: () => void
}) {
  const locked = useRef(false)
  const [outcome, setOutcome] = useState<string | null>(null)
  const respond = async (choice: NativeApprovalChoice) => {
    const request = nativeApprovalAnswer(row, choice)
    if (!request || locked.current) return
    locked.current = true
    setOutcome(t('Sending…'))
    try {
      const http = 'host' in row ? keptGateway(row.host).http : shownHostHttp(shownHost)
      const data = await http<{ ok?: boolean; status?: string }>('POST', request.path, request.body)
      setOutcome(data?.ok === true && data.status === 'answered'
        ? t('Answered') : t('Open the chat'))
    } catch {
      setOutcome(t('Open the chat'))
    } finally {
      window.dispatchEvent(new Event(WAITING_CHANGED))
    }
  }
  return <article className="needs-item" data-motion-key={`native\n${row.id}`}>
    <div className="needs-top">{badge ? <HostBadgeMark badge={badge} /> : null}
      <strong>{row.profile ?? 'default'} · {row.title}</strong></div>
    <p>{row.summary}</p>
    {row.approval?.command ? <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.approval.command}</pre>
      : <p>{t('This card can’t show all of it. Approve it in its chat, or deny it here.')}</p>}
    {row.approval?.choices.map(choice => <button key={choice} className="link" disabled={outcome !== null}
      onClick={() => void respond(choice)}>{choice === 'once' ? t('Allow once') : t('Decline')}</button>)}
    <button className="link" onClick={onOpen}>{t('Go to the chat')}</button>
    {outcome && <p role="status">{outcome}</p>}
  </article>
}
