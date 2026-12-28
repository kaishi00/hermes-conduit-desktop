import { t } from '@shared/i18n'
import { useChatCheck, type ChatCheck } from '../state/chatCheck'
import { useTranscriptValue, type TranscriptStore } from '../state/transcriptStore'
import { HeldButton } from './HeldButton'
import { Icon } from './icons'

/**
 * The open chat couldn't be read: a line over the composer, with a Retry that
 * only reads, until a read works. A running turn's own line speaks at the same
 * spot, and with no connection the header does.
 */
export function ChatCheckLine({ check, store, connected, onRetry }: { check: ChatCheck; store: TranscriptStore; connected: boolean; onRetry: () => void }) {
  const status = useChatCheck(check)
  const quiet = useTranscriptValue(store, state => !state.running && state.items.length > 0)
  if (!connected || !quiet || (status !== 'failed' && status !== 'retrying')) return null
  const retrying = status === 'retrying'
  return (
    <div className="chat-check-line" role="status">
      <Icon name="warning" />
      <span>{t('Couldn’t check for new messages')}</span>
      <HeldButton className="secondary" held={retrying} onClick={onRetry}>
        {retrying ? t('Checking…') : t('Retry')}
      </HeldButton>
    </div>
  )
}
