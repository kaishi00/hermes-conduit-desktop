import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { useChat } from '../state/useChat'
import { useTranscript } from '../state/transcriptStore'
import type { ChatDisplay } from '../state/display'
import { Transcript } from './Transcript'
import { useReplySpeeds } from '../state/useReplySpeeds'
import { Icon } from './icons'
import { enterSendsNow, useEnterSends } from '../state/returnKey'
import { useMouseBack } from '../state/mouseBack'

/** The chat kept beside the open one. */
export interface BesideChat {
  id: string
  profile?: string
  title?: string
}

/** The pane draws its chat's newest rows; Swap shows the whole chat. */
export const BESIDE_ROWS = 60

/**
 * A chat beside the open one, after the phone's pane (all-live stage 2): in a
 * wide window, Open Beside on a chat's row opens that chat and keeps the one
 * on screen here, so a reply can be watched in one while writing in the
 * other. Live from Hermes: its newest rows, the reply as it streams, Swap and
 * Close, and a plain message box. Nothing else here acts on the chat: its
 * rows take no actions, and a question or an approval it waits on is answered
 * after Swap.
 */
export function BesideChatPane({
  chat,
  host,
  sessionAuthority,
  connected,
  author,
  face,
  display,
  onSwap,
  onClose,
  onOpenInWindow,
  onBack,
  onOpenChat
}: {
  chat: BesideChat
  /** The dashboard it's on, so it shares the main pane's kept transcripts. */
  host: string
  sessionAuthority: boolean
  connected: boolean
  author: string
  /** The answering bot's picture over each reply. */
  face?: (moving: boolean) => React.ReactNode
  display?: ChatDisplay
  onSwap?: () => void
  onClose?: () => void
  /** The pane's Open in New Window, where there's room for another window. */
  onOpenInWindow?: () => void
  /**
   * A workstream in its Bot Chat's Work panel (issue 3771, the phone's mockup A): Back to the work list
   * and Open Chat (the workstream in the chat pane, in its Bot Chat's place) stand for Swap and Close.
   */
  onBack?: () => void
  onOpenChat?: () => void
}) {
  const { transcriptStore, chat: open, loading, error, send } = useChat(chat.id, chat.profile, sessionAuthority, connected, false, undefined, host)
  const transcript = useTranscript(transcriptStore)
  const replySpeeds = useReplySpeeds(open.storedId ?? open.liveId, chat.profile, connected, transcript.running, false)
  const [text, setText] = useState('')
  const enterSends = useEnterSends()
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setText(''), [chat.id])

  // Words only, while the chat is between turns and Hermes is connected.
  const canSend = connected && !transcript.running && !sending && !!text.trim()
  const submit = async () => {
    if (!canSend) return
    const words = text
    setSending(true)
    setText('')
    // It has no queue dock: a send forwarded behind a turn in the gateway stays in its chat.
    const sent = await send(words, [], undefined, { noDock: true })
    // One that didn't go keeps its words in the box.
    if (sent === false) setText(current => current || words)
    setSending(false)
  }

  // The mouse's back button goes back to the work list, as Back elsewhere.
  useMouseBack(onBack)
  const shown = transcript.items.length > BESIDE_ROWS ? { ...transcript, items: transcript.items.slice(-BESIDE_ROWS) } : transcript
  return (
    <aside className="ws-panel beside-chat" aria-label={onBack ? open.title || chat.title || t('Chat') : t('Beside chat')}>
      <div className="ws-head">
        {onBack ? (
          <button className="staged-remove" data-back aria-label={t('Back')} title={`${t('Back')}: ${t('Goes back to the work list.')}`} onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : null}
        <span className="ws-title">{open.title || chat.title || t('Chat')}</span>
        {transcript.running ? <span className="beside-working">{t('Working…')}</span> : null}
        <span className="spacer" />
        {onBack && onOpenChat ? (
          <button className="link" onClick={onOpenChat} aria-label={t('Open Chat')} title={t('Open Chat')}>
            {t('Open Chat')}
          </button>
        ) : null}
        {!onBack && onOpenInWindow ? (
          <button
            className="staged-remove"
            onClick={onOpenInWindow}
            aria-label={t('Open in New Window')}
            title={`${t('Open in New Window')}: ${t('Moves this chat to a window of its own, and closes the pane.')}`}
          >
            <Icon name="window" />
          </button>
        ) : null}
        {onBack ? null : (
          <>
            <button className="link" onClick={onSwap} aria-label={t('Swap Chats')} title={t('Swap Chats')}>
              {t('Swap')}
            </button>
            <button className="staged-remove" aria-label={t('Close Chat Beside')} title={t('Close Chat Beside')} onClick={onClose}>
              <Icon name="close" />
            </button>
          </>
        )}
      </div>
      <div className="beside-rows">
        <Transcript
          state={shown}
          loading={loading}
          error={error}
          profile={chat.profile}
          author={author}
          face={face}
          display={display}
          sessionId={open.liveId ?? undefined}
          replySpeeds={replySpeeds.rows}
        />
      </div>
      <form
        className="beside-box"
        onSubmit={e => {
          e.preventDefault()
          void submit()
        }}
      >
        <textarea
          ref={box}
          rows={2}
          value={text}
          placeholder={t('Message {name}…', { name: author })}
          aria-label={t('Message {name}…', { name: author })}
          disabled={!connected}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (enterSendsNow(e.nativeEvent, enterSends, window.conduit.platform === 'darwin')) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <button
          type="submit"
          className="send beside-send"
          disabled={!canSend}
          aria-label={t('Send')}
          title={transcript.running ? t('Sends once the reply has finished') : t('Send')}
        >
          <Icon name="send" />
        </button>
      </form>
    </aside>
  )
}
