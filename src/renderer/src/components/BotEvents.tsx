import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { language, t } from '@shared/i18n'
import { gateway, shownHostHttp } from '../gateway'
import { ask } from '../state/dialogs'
import { relativeTime } from '../state/pulseLook'
import { SummaryHost } from '../state/useStepSummaries'
import {
  newRule,
  readEventRules,
  removeEventRule,
  ruleName,
  saveEventRule,
  sourceName,
  typedList,
  type EventRule,
  type EventRules,
  type Http,
  type Outcome
} from '../state/connectorEvents'
import { Select } from './Select'

const OTHER = '\u0000other'

const OUTCOME_TITLES: Record<Outcome, () => string> = {
  delivered: () => t('Delivered'),
  queued: () => t('Queued'),
  held: () => t('Held (too many this hour)'),
  blocked: () => t('Blocked'),
  duplicate: () => t('Already shown'),
  failed: () => t('Not delivered')
}

/**
 * Edit Bot > Events, after the phone's BotEventsView: rules that bring email, Slack and other platforms'
 * messages the bot gets into its Bot Chat, as a notice or a turn. The plugin keeps them; a rule saves with
 * Save, so a half-typed filter never fires. Hidden where the plugin doesn't serve them.
 */
export function BotEvents({ bot, botName, host }: { bot: string; botName: string; host?: string }) {
  const contextHost = useContext(SummaryHost)
  const pageHost = host ?? (contextHost || undefined)
  const http: Http = useMemo(() => {
    const send = pageHost ? shownHostHttp(pageHost) : gateway.http
    return (method, path, body) => send(method, path, body)
  }, [pageHost])
  const [rules, setRules] = useState<EventRules | null>(null)
  const [missing, setMissing] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [editing, setEditing] = useState<EventRule | null>(null)
  // Another bot opened in the editor: an older read is dropped.
  const generation = useRef(0)
  const loaded = useRef(false)

  const load = async () => {
    const mine = ++generation.current
    setLoadError(false)
    try {
      const read = await readEventRules(http, bot)
      if (generation.current === mine) {
        loaded.current = true
        setRules(read)
      }
    } catch (e) {
      if (generation.current !== mine) return
      // A 404 on the first read hides the section (no route on this plugin); a later one is a failed read, so
      // an open rule editor isn't thrown away.
      if ((e as { code?: unknown }).code === 404 && !loaded.current) setMissing(true)
      else setLoadError(true)
    }
  }

  useEffect(() => {
    setRules(null)
    loaded.current = false
    setMissing(false)
    setEditing(null)
    void load()
  }, [bot])

  if (missing) return null
  return (
    <section className="pset-section bot-events">
      <h2>{t('Events')}</h2>
      {!rules ? (
        loadError ? (
          <div className="pset-row">
            <span className="meta">{t('Couldn’t load the event rules.')}</span>
            <button className="secondary" onClick={() => void load()}>
              {t('Try Again')}
            </button>
          </div>
        ) : (
          <p className="meta">{t('Loading…')}</p>
        )
      ) : (
        <>
          {loadError ? <p className="error-text">{t('Couldn’t load the event rules.')}</p> : null}
          {!rules.supported ? <p className="pset-warn">{t('This Hermes can’t bring events to a Bot Chat yet. Update Hermes to use these rules.')}</p> : null}
          <p className="meta">
            {t('Bring messages that reach {bot} on email, Slack or another platform it’s connected to into its Bot Chat. They’re shown as outside content, never as your words.', {
              bot: botName
            })}
          </p>
          <ul className="bot-holds-list">
            {rules.rules.map(rule =>
              editing?.id === rule.id ? null : (
                <li key={rule.id} className="bot-hold">
                  <div className="bot-hold-head">
                    <strong>{ruleName(rule)}</strong>
                    <span className="meta">{!rule.enabled ? t('Off') : rule.delivery === 'wake' ? t('Turn') : t('Notice')}</span>
                    <button className="secondary" disabled={editing !== null} onClick={() => setEditing(rule)}>
                      {t('Edit')}
                    </button>
                  </div>
                </li>
              )
            )}
          </ul>
          {editing ? (
            <RuleEditor
              key={editing.id || 'new'}
              rule={editing}
              sources={rules.sources}
              botName={botName}
              onCancel={() => setEditing(null)}
              onSave={async rule => {
                const saved = await saveEventRule(http, bot, rule)
                generation.current++
                setLoadError(false)
                setRules(saved)
                setEditing(null)
              }}
              onRemove={
                editing.id
                  ? async () => {
                      const saved = await removeEventRule(http, bot, editing.id)
                      generation.current++
                      setLoadError(false)
                      setRules(saved)
                      setEditing(null)
                    }
                  : undefined
              }
            />
          ) : (
            <button className="secondary" onClick={() => setEditing(newRule(rules.sources[0] ?? 'email'))}>
              {t('Add Rule')}
            </button>
          )}
          {/* Refresh is always there: an event sent to try a new rule shows here once it's read again. */}
          <div className="bot-hold-head">
            <h3>{t('Recent Events')}</h3>
            <span className="spacer" />
            <button className="secondary" onClick={() => void load()}>
              {t('Refresh')}
            </button>
          </div>
          {rules.log.length ? (
            <>
              <ul className="bot-holds-list">
                {rules.log.slice(0, 20).map((entry, index) => (
                  <li key={`${index}:${entry.at}`} className="bot-hold">
                    <span className={`meta bot-hold-standing ${entry.outcome === 'delivered' ? 'ok' : entry.outcome === 'queued' || entry.outcome === 'duplicate' ? '' : 'warn'}`}>
                      {OUTCOME_TITLES[entry.outcome]()} · {relativeTime(new Date(entry.at * 1000), new Date(), language())}
                    </span>
                    <span>{[entry.sender, entry.headline].filter(Boolean).join(' · ')}</span>
                    {entry.detail ? <span className="meta">{entry.detail}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
    </section>
  )
}

function RuleEditor({
  rule: start,
  sources: offered,
  botName,
  onCancel,
  onSave,
  onRemove
}: {
  rule: EventRule
  sources: string[]
  botName: string
  onCancel: () => void
  onSave: (rule: EventRule) => Promise<void>
  onRemove?: () => Promise<void>
}) {
  const [rule, setRule] = useState(start)
  const [senders, setSenders] = useState(start.senders.join(', '))
  const [chats, setChats] = useState(start.chats.join(', '))
  const [words, setWords] = useState(start.words.join(', '))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Other types any platform the bot's gateway serves, by Hermes' name for it (irc, google_chat).
  const [typesSource, setTypesSource] = useState(false)
  const sources = offered.includes(start.source) ? offered : [...offered, start.source]
  const change = (patch: Partial<EventRule>) => setRule(current => ({ ...current, ...patch }))

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!onRemove) return
    const sure = await ask(t('Delete this rule?'), { confirm: t('Delete Rule'), destructive: true })
    if (sure) await run(onRemove)
  }

  const source = sourceName(rule.source)
  return (
    <div className="bot-hold bot-event-editor">
      {failed ? <p className="error-text">{t('Couldn’t save that rule. Try again.')}</p> : null}
      <input type="text" placeholder={t('Name (optional)')} aria-label={t('Name (optional)')} value={rule.name} disabled={busy} onChange={e => change({ name: e.target.value })} />
      <div className="pset-row">
        <span>{t('Platform')}</span>
        <Select
          className="language-select"
          value={typesSource ? OTHER : rule.source}
          disabled={busy}
          onChange={value => {
            setTypesSource(value === OTHER)
            change({ source: value === OTHER ? '' : value })
          }}
        >
          {sources.map(s => (
            <option key={s} value={s}>
              {sourceName(s)}
            </option>
          ))}
          <option value={OTHER}>{t('Other')}</option>
        </Select>
      </div>
      {typesSource ? (
        <input type="text" placeholder={t('Platform')} aria-label={t('Platform')} value={rule.source} disabled={busy} onChange={e => change({ source: e.target.value })} />
      ) : null}
      <input type="text" placeholder={t('Senders')} aria-label={t('Senders')} value={senders} disabled={busy} onChange={e => setSenders(e.target.value)} />
      <p className="meta">{t('Addresses, names or ids, separated by commas. @example.com matches a whole domain.')}</p>
      <input type="text" placeholder={t('Chats or channels')} aria-label={t('Chats or channels')} value={chats} disabled={busy} onChange={e => setChats(e.target.value)} />
      <input type="text" placeholder={t('Words')} aria-label={t('Words')} value={words} disabled={busy} onChange={e => setWords(e.target.value)} />
      <p className="meta">
        {t('A message matches when it has any one of these words. Leave all three empty to bring every {source} message {bot} gets.', { source, bot: botName })}
      </p>
      <div className="pset-row">
        <span>{t('Shown As')}</span>
        <Select className="language-select" value={rule.delivery} disabled={busy} onChange={value => change({ delivery: value === 'wake' ? 'wake' : 'notice' })}>
          <option value="notice">{t('Notice')}</option>
          <option value="wake">{t('Turn')}</option>
        </Select>
      </div>
      <p className="meta">
        {rule.delivery === 'wake'
          ? t('{bot} takes a turn on it in its Bot Chat, as outside content that isn’t from you and isn’t approval to act.', { bot: botName })
          : t('A note in the Bot Chat and a notification. {bot} sees it next time you write but doesn’t answer it.', { bot: botName })}
      </p>
      <div className="pset-row">
        <span>{t('Content')}</span>
        <Select className="language-select" value={rule.content} disabled={busy} onChange={value => change({ content: value === 'full' ? 'full' : 'excerpt' })}>
          <option value="excerpt">{t('Headline and Start')}</option>
          <option value="full">{t('The Message Too')}</option>
        </Select>
      </div>
      <p className="meta">{rule.content === 'full' ? t('The headline and the message, up to 4,000 characters.') : t('The headline and the first 500 characters.')}</p>
      <label className="toggle">
        <input type="checkbox" role="switch" checked={rule.botChatOnly} disabled={busy} onChange={e => change({ botChatOnly: e.target.checked })} />
        {t('Bot Chat Only')}
      </label>
      <p className="meta">
        {rule.botChatOnly
          ? t('The message’s own chat doesn’t answer it: it only comes to the Bot Chat.')
          : t('The message’s own chat answers it as usual, and it also comes to the Bot Chat.')}
      </p>
      <label className="toggle">
        <input type="checkbox" role="switch" checked={rule.enabled} disabled={busy} onChange={e => change({ enabled: e.target.checked })} />
        {t('On')}
      </label>
      <div className="bot-hold-head">
        {onRemove ? (
          <button className="secondary" disabled={busy} onClick={() => void remove()}>
            {t('Delete Rule')}
          </button>
        ) : null}
        <span className="spacer" />
        <button className="secondary" disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button
          className="primary"
          disabled={busy || !rule.source.trim()}
          onClick={() =>
            void run(() =>
              onSave({ ...rule, source: rule.source.trim().toLowerCase(), senders: typedList(senders), chats: typedList(chats), words: typedList(words) })
            )
          }
        >
          {t('Save')}
        </button>
      </div>
    </div>
  )
}
