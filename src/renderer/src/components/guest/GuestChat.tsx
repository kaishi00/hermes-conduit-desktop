/**
 * One guest chat (Chat mockup): the owner's page of it, this computer's own
 * turns as the main process places them, and what each reply says while it
 * runs, stops or fails. Conduit on iPhone's twins are GuestChatView and
 * GuestChatModel.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import type { GuestPrompt } from '@shared/guestTranscript'
import { isClosed } from '@shared/guestTranscript'
import type { GuestBotRow, GuestMessageRow, GuestOwner, GuestTurnRow } from '@shared/guestTypes'
import { authorName, chatTurns, offersAlways, ownerLabel, replyView, requestErrorMessage, retryToolLines, SHARED_REFRESH_MS } from '../../state/guestCopy'
import { useGuestTurns } from '../../state/guestApp'
import { ask } from '../../state/dialogs'
import { Markdown, StreamingMarkdown } from '../Markdown'
import { Icon } from '../icons'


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
  const [sending, setSending] = useState(false)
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
  }, [api, inbox, chat, take])

  // Every turn sent to this chat, from this window, another one or before a relaunch (main keeps them).
  const pageUserTexts = useMemo(() => messages.filter((m) => m.role === 'user').map((m) => m.text), [messages])
  const pageNewestAt = useMemo(() => messages.reduce((newest, m) => Math.max(newest, m.at), 0), [messages])
  const rows = useMemo(() => chatTurns(turns, chat, bot.id, pageUserTexts, pageNewestAt), [turns, chat, bot.id, pageUserTexts, pageNewestAt])
  // A reply that finishes is read back from the page, so the chat shows what the owner keeps.
  const closedCount = useMemo(() => [...turns.values()].filter((row) => row.chat === chat && isClosed(row.snapshot.state)).length, [turns, chat])

  useEffect(() => { void load() }, [chat, closedCount]) // eslint-disable-line react-hooks/exhaustive-deps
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

  // A new chat's send that stopped waiting for its accept: a late accept names this chat.
  const [newTurn, setNewTurn] = useState<string | null>(null)
  useEffect(() => {
    if (!newTurn || (chat && chat !== 'new')) return
    const named = turns.get(newTurn)?.chat
    if (!named || named === 'new') return
    setNewTurn(null)
    setChat(named)
    onChat?.(named)
  }, [turns, newTurn, chat, onChat])

  const running = useMemo(() => [...rows].reverse().find((row) => !isClosed(row.snapshot.state))?.snapshot.turn ?? null, [rows])
  const retried = useMemo(() => new Set([...turns.values()].flatMap((row) => (row.retryOf ? [row.retryOf] : []))), [turns])

  /** Sends; false when refused (the refusal's words show). The message shows at once, from main. */
  async function send(text: string, retryOf: string | null = null): Promise<boolean> {
    setNotice(null)
    setSending(true)
    try {
      const outcome = await api.send(inbox, chat ?? 'new', bot.id, text, retryOf)
      if (!outcome.ok) {
        take(outcome.code)
        return false
      }
      if (outcome.value.chat !== 'new' && outcome.value.chat !== chat) {
        setChat(outcome.value.chat)
        onChat?.(outcome.value.chat)
      } else if (outcome.value.chat === 'new') setNewTurn(outcome.value.turn)
      return true
    } finally {
      setSending(false)
    }
  }

  async function submit() {
    const text = draft.trim()
    if (!text || running || sending) return
    setDraft('')
    // Refused (busy, too long, unavailable): the words go back in the box to send again.
    if (!(await send(text))) setDraft((now) => (now ? now : text))
  }

  async function stop() {
    if (!running) return
    const outcome = await api.stop(inbox, running)
    if (!outcome.ok) take(outcome.code)
  }

  async function retry(row: GuestTurnRow) {
    if (retried.has(row.snapshot.turn)) return
    const lines = retryToolLines(row.snapshot, bot.name)
    if (lines.length && !(await ask([t('Try again anyway?'), ...lines].join('\n'), { confirm: t('Retry') }))) return
    await send(row.text, row.snapshot.turn)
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
  useEffect(() => bottom.current?.scrollIntoView?.({ block: 'end' }), [messages.length, rows])

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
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
        {rows.map((row) => (
          <GuestTurn key={row.snapshot.turn} row={row} bot={bot} now={now} retried={retried.has(row.snapshot.turn)}
            onRetry={() => void retry(row)} onCheckAgain={(after) => void api.sync(inbox, row.snapshot.turn, after)}
            onAnswer={(prompt, choice) => void answer(row.snapshot.turn, prompt, choice)} />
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
          <button type="button" className="guest-send" onClick={() => void submit()} disabled={!draft.trim() || sending} aria-label={t('Send')} title={t('Send')}><Icon name="send" /></button>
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
      {/* Everything here comes from someone else's Hermes: drawn as outside text, nothing fetched or run. */}
      <Markdown text={message.text} sent />
      {message.truncated ? <p className="hint">{t("(shortened: open on {owner}'s computer for the rest)", { owner: ownerLabel(owner.ownerName) })}</p> : null}
    </div>
  )
}

export function GuestTurn({ row, bot, now, retried, onRetry, onCheckAgain, onAnswer }: {
  /** `wordsOnPage`: the page above already shows the message, so only the reply is drawn. */
  row: GuestTurnRow & { wordsOnPage?: boolean }
  bot: GuestBotRow
  now: number
  /** A retry of this turn was sent already: no second Retry. */
  retried: boolean
  onRetry: () => void
  onCheckAgain: (after: number) => void
  onAnswer: (prompt: GuestPrompt, choice: string) => void
}) {
  // Main's clock is in seconds.
  const view = replyView(row.snapshot, row.sentAt * 1000, now, bot.name)
  const prompt = row.snapshot.openPrompt ?? null
  return (
    <>
      {row.wordsOnPage ? null : (
        <div className="guest-message user">
          <div className="guest-author">{t('You')}</div>
          <Markdown text={row.text} sent />
        </div>
      )}
      <div className="guest-message bot">
        {view.kind === 'moment' ? <p className="hint">{t('{bot} is taking a moment…', { bot: bot.name })}</p> : null}
        {view.kind === 'arriving' ? (view.text ? <StreamingMarkdown text={view.text} sent /> : <span className="guest-dots" aria-hidden>…</span>) : null}
        {view.kind === 'checking' ? (
          <>
            {view.text ? <Markdown text={view.text} sent /> : null}
            <p className="hint">
              {t('Checking on this reply…')}{' '}
              <button className="link-button" type="button" onClick={() => onCheckAgain(row.snapshot.lastContiguous)}>{t('Check again')}</button>
            </p>
          </>
        ) : null}
        {view.kind === 'done' ? <Markdown text={view.text} sent /> : null}
        {view.kind === 'didnt-finish' ? (
          <>
            {view.text ? <Markdown text={view.text} sent /> : null}
            <p className="hint">{t("This reply didn't finish.")}</p>
            {view.tools.map((line) => <p key={line} className="hint">{line}</p>)}
            {!retried ? <button className="secondary" type="button" onClick={onRetry}>{t('Retry')}</button> : null}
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
