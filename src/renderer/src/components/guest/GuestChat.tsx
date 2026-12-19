/**
 * One guest chat (Chat mockup): the owner's page of it, this computer's own
 * turns as the main process places them, and what each reply says while it
 * runs, stops or fails. Conduit on iPhone's twins are GuestChatView and
 * GuestChatModel.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import type { GuestPrompt, GuestTurnSnapshot } from '@shared/guestTranscript'
import { isClosed } from '@shared/guestTranscript'
import type { GuestBotRow, GuestMessageRow, GuestOwner } from '@shared/guestTypes'
import { authorName, offersAlways, ownerLabel, replyView, requestErrorMessage, retryToolLines, SHARED_REFRESH_MS } from '../../state/guestCopy'
import { useGuestTurns } from '../../state/guestApp'
import { ask } from '../../state/dialogs'
import { Markdown, StreamingMarkdown } from '../Markdown'
import { Icon } from '../icons'

interface SentTurn { id: string; text: string; sentAt: number; retried: boolean }

export function GuestChat({ owner, bot, chat: openedChat, shared, onChat, onClosed }: {
  owner: GuestOwner
  bot: GuestBotRow
  /** null: a new chat, named by the owner's accept. */
  chat: string | null
  /** Others can post here: read again every 30 s while open. */
  shared: boolean
  onChat?: (chat: string) => void
  /** The owner said this chat isn't this guest's (any more). */
  onClosed?: () => void
}) {
  const [chat, setChat] = useState(openedChat)
  const [messages, setMessages] = useState<GuestMessageRow[]>([])
  const [more, setMore] = useState(false)
  const [sent, setSent] = useState<SentTurn[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const turns = useGuestTurns(owner.inbox)
  const inbox = owner.inbox
  const api = window.conduit.guest

  const take = useCallback((code: string) => {
    if (code === 'not_yours' || code === 'revoked') onClosed?.()
    else setNotice(requestErrorMessage(code, bot.name, owner.ownerName))
  }, [bot.name, owner.ownerName, onClosed])

  const load = useCallback(async () => {
    if (!chat || chat === 'new') return
    const page = await api.page(inbox, chat)
    if (!page.ok) return take(page.code)
    setMessages(page.value.messages)
    setMore(page.value.more)
    // A turn of ours the page now holds is shown from the page.
    const texts = new Set(page.value.messages.filter((m) => m.role === 'user').map((m) => m.text))
    setSent((rows) => rows.filter((row) => {
      const entry = turns.get(row.id)
      return !(entry && isClosed(entry.snapshot.state) && texts.has(row.text))
    }))
  }, [api, inbox, chat, take, turns])

  useEffect(() => { void load() }, [chat]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!shared || !chat) return
    const timer = setInterval(() => void load(), SHARED_REFRESH_MS)
    return () => clearInterval(timer)
  }, [shared, chat, load])
  // "Taking a moment" turns on by the clock, not by a new envelope.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const running = useMemo(() => [...sent].reverse().find((row) => {
    const entry = turns.get(row.id)
    return !entry || !isClosed(entry.snapshot.state)
  })?.id ?? null, [sent, turns])

  async function send(text: string, retryOf: string | null = null) {
    setNotice(null)
    const outcome = await api.send(inbox, chat ?? 'new', bot.id, text, retryOf)
    if (!outcome.ok) return take(outcome.code)
    if (outcome.value.chat !== 'new' && outcome.value.chat !== chat) {
      setChat(outcome.value.chat)
      onChat?.(outcome.value.chat)
    }
    setSent((rows) => [...rows, { id: outcome.value.turn, text, sentAt: Date.now(), retried: false }])
  }

  function submit() {
    const text = draft.trim()
    if (!text || running) return
    setDraft('')
    void send(text)
  }

  async function stop() {
    if (!running) return
    const outcome = await api.stop(inbox, running)
    if (!outcome.ok) take(outcome.code)
  }

  async function retry(row: SentTurn) {
    if (row.retried) return
    const lines = retryToolLines(turns.get(row.id)?.snapshot, bot.name)
    if (lines.length && !(await ask([t('Try again anyway?'), ...lines].join('\n'), { confirm: t('Retry') }))) return
    setSent((rows) => rows.map((r) => (r.id === row.id ? { ...r, retried: true } : r)))
    await send(row.text, row.id)
  }

  async function answer(turn: string, prompt: GuestPrompt, choice: string) {
    const outcome = await api.answer(inbox, turn, prompt.id, choice)
    if (!outcome.ok) take(outcome.code)
  }

  async function earlier() {
    const first = messages[0]
    if (!chat || !first) return
    const page = await api.page(inbox, chat, first.id)
    if (!page.ok) return
    setMessages((rows) => [...page.value.messages, ...rows])
    setMore(page.value.more)
  }

  const bottom = useRef<HTMLDivElement>(null)
  useEffect(() => bottom.current?.scrollIntoView?.({ block: 'end' }), [messages.length, sent.length, turns])

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <div className="guest-chat">
      <header className="guest-chat-header">
        <h2>{bot.name}</h2>
        {shared ? <span className="guest-chip">{t('Shared with {owner}', { owner: ownerLabel(owner.ownerName) })}</span> : null}
      </header>
      <div className="guest-chat-body">
        {more ? <button className="link-button" type="button" onClick={() => void earlier()}>{t('Show earlier messages')}</button> : null}
        {messages.map((message) => <GuestMessage key={message.id} message={message} owner={owner} />)}
        {sent.map((row) => (
          <GuestTurn key={row.id} row={row} bot={bot} entry={turns.get(row.id)} now={now}
            onRetry={() => void retry(row)} onCheckAgain={(after) => void api.sync(inbox, row.id, after)}
            onAnswer={(prompt, choice) => void answer(row.id, prompt, choice)} />
        ))}
        {notice ? <div className="error-text" role="alert">{notice}</div> : null}
        <div ref={bottom} />
      </div>
      <div className="guest-composer">
        <textarea rows={1} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKey}
          placeholder={t('Message {bot}', { bot: bot.name })} aria-label={t('Message {bot}', { bot: bot.name })} />
        {running ? (
          <button type="button" className="guest-send" onClick={() => void stop()} aria-label={t('Stop')} title={t('Stop')}><Icon name="stop" /></button>
        ) : (
          <button type="button" className="guest-send" onClick={submit} disabled={!draft.trim()} aria-label={t('Send')} title={t('Send')}><Icon name="send" /></button>
        )}
      </div>
    </div>
  )
}

function GuestMessage({ message, owner }: { message: GuestMessageRow; owner: GuestOwner }) {
  const author = message.role === 'user' ? authorName(message, owner) : null
  return (
    <div className={`guest-message ${message.role === 'user' ? 'user' : 'bot'}`}>
      {author ? <div className="guest-author">{author}</div> : null}
      <Markdown text={message.text} sent={message.role === 'user'} />
      {message.truncated ? <p className="hint">{t("(shortened: open on {owner}'s computer for the rest)", { owner: ownerLabel(owner.ownerName) })}</p> : null}
    </div>
  )
}

export function GuestTurn({ row, bot, entry, now, onRetry, onCheckAgain, onAnswer }: {
  row: SentTurn
  bot: GuestBotRow
  entry: { snapshot: GuestTurnSnapshot } | undefined
  now: number
  onRetry: () => void
  onCheckAgain: (after: number) => void
  onAnswer: (prompt: GuestPrompt, choice: string) => void
}) {
  const view = replyView(entry?.snapshot, row.sentAt, now, bot.name)
  const prompt = entry?.snapshot.openPrompt ?? null
  return (
    <>
      <div className="guest-message user">
        <div className="guest-author">{t('You')}</div>
        <Markdown text={row.text} sent />
      </div>
      <div className="guest-message bot">
        {view.kind === 'moment' ? <p className="hint">{t('{bot} is taking a moment…', { bot: bot.name })}</p> : null}
        {view.kind === 'arriving' ? (view.text ? <StreamingMarkdown text={view.text} /> : <span className="guest-dots" aria-hidden>…</span>) : null}
        {view.kind === 'checking' ? (
          <>
            {view.text ? <Markdown text={view.text} /> : null}
            <p className="hint">
              {t('Checking on this reply…')}{' '}
              <button className="link-button" type="button" onClick={() => onCheckAgain(entry?.snapshot.lastContiguous ?? -1)}>{t('Check again')}</button>
            </p>
          </>
        ) : null}
        {view.kind === 'done' ? <Markdown text={view.text} /> : null}
        {view.kind === 'didnt-finish' ? (
          <>
            {view.text ? <Markdown text={view.text} /> : null}
            <p className="hint">{t("This reply didn't finish.")}</p>
            {view.tools.map((line) => <p key={line} className="hint">{line}</p>)}
            {!row.retried ? <button className="secondary" type="button" onClick={onRetry}>{t('Retry')}</button> : null}
          </>
        ) : null}
        {view.kind === 'refused' ? <p className="hint">{view.words}</p> : null}
        {prompt ? <GuestPromptCard prompt={prompt} onAnswer={(choice) => onAnswer(prompt, choice)} /> : null}
      </div>
    </>
  )
}

export function GuestPromptCard({ prompt, onAnswer }: { prompt: GuestPrompt; onAnswer: (choice: string) => void }) {
  const [text, setText] = useState('')
  if (prompt.kind === 'approval') {
    return (
      <div className="guest-prompt">
        <div className="guest-prompt-label">{t('APPROVAL NEEDED')}</div>
        <p>{prompt.text}</p>
        <p className="hint">{t("You started this, so it's yours to approve.")}</p>
        <div className="guest-prompt-actions">
          <button className="primary" type="button" onClick={() => onAnswer('once')}>{t('Allow once')}</button>
          {offersAlways(prompt) ? <button className="secondary" type="button" onClick={() => onAnswer('always')}>{t('Always allow')}</button> : null}
          <button className="secondary danger" type="button" onClick={() => onAnswer('deny')}>{t('Deny')}</button>
        </div>
      </div>
    )
  }
  return (
    <div className="guest-prompt">
      <p>{prompt.text}</p>
      {prompt.choices.length ? (
        <div className="guest-prompt-actions">
          {prompt.choices.map((choice) => <button key={choice} className="secondary" type="button" onClick={() => onAnswer(choice)}>{choice}</button>)}
        </div>
      ) : (
        <div className="guest-prompt-actions">
          <input value={text} onChange={(event) => setText(event.target.value)} placeholder={t('Your answer')} aria-label={t('Your answer')} />
          <button className="primary" type="button" disabled={!text.trim()} onClick={() => onAnswer(text.trim())}>{t('Send')}</button>
        </div>
      )}
    </div>
  )
}
