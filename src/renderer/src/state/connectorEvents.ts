import { t } from '../../../shared/i18n'
import { dashboardProfilePath } from './dashboardProfile'

/**
 * Connector events in a Bot Chat, after the phone's ConnectorEvents.swift (hermes-conduit docs/FEATURE_MAP.md
 * "Connector events in a Bot Chat", notifier #1626): a bot's rules that bring an email, a Slack message or a
 * message on any other platform its gateway serves into its Bot Chat, as a notice or a turn. The plugin keeps
 * them in the bot's profile (notifier event_routes.py); Edit Bot > Events reads and changes them.
 */
export const EVENT_ROUTES = '/api/plugins/conduit_push/event-routes'

export type Delivery = 'notice' | 'wake'
export type Content = 'excerpt' | 'full'
export type Outcome = 'delivered' | 'queued' | 'held' | 'blocked' | 'duplicate' | 'failed'

export interface EventRule {
  id: string
  name: string
  source: string
  enabled: boolean
  delivery: Delivery
  content: Content
  botChatOnly: boolean
  senders: string[]
  chats: string[]
  words: string[]
}

export interface EventLogEntry {
  at: number
  outcome: Outcome
  ruleId: string
  sender: string
  headline: string
  detail: string
}

export interface EventRules {
  /** Whether this Hermes' gateway can fire the rules (its admission hook). */
  supported: boolean
  rules: EventRule[]
  log: EventLogEntry[]
  sources: string[]
}

export const OFFERED_SOURCES = ['email', 'slack', 'telegram', 'discord', 'whatsapp', 'signal', 'sms', 'matrix', 'mattermost', 'teams']
const OUTCOMES: Outcome[] = ['delivered', 'queued', 'held', 'blocked', 'duplicate', 'failed']

/** A new rule as the plugin makes one: a notice, the headline and the first 500 characters, the message's own chat still answering (Eric, 2026-12-17). */
export const newRule = (source: string): EventRule => ({
  id: '',
  name: '',
  source,
  enabled: true,
  delivery: 'notice',
  content: 'excerpt',
  botChatOnly: false,
  senders: [],
  chats: [],
  words: []
})

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

export function parseRule(json: unknown): EventRule | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id || typeof o.source !== 'string' || !o.source) return null
  return {
    id: o.id,
    name: typeof o.name === 'string' ? o.name : '',
    source: o.source,
    enabled: o.enabled !== false,
    delivery: o.delivery === 'wake' ? 'wake' : 'notice',
    content: o.content === 'full' ? 'full' : 'excerpt',
    botChatOnly: o.bot_chat_only === true,
    senders: strings(o.senders),
    chats: strings(o.chats),
    words: strings(o.words)
  }
}

/** What `GET /event-routes` answers, or null for anything else. */
export function parseEventRules(json: unknown): EventRules | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  if (!Array.isArray(o.rules)) return null
  const log = (Array.isArray(o.log) ? o.log : []).flatMap((raw): EventLogEntry[] => {
    const e = (raw ?? {}) as Record<string, unknown>
    if (!OUTCOMES.includes(e.outcome as Outcome) || typeof e.at !== 'number') return []
    const text = (v: unknown) => (typeof v === 'string' ? v : '')
    return [{ at: e.at, outcome: e.outcome as Outcome, ruleId: text(e.rule_id), sender: text(e.sender), headline: text(e.headline), detail: text(e.detail) }]
  })
  const sources = strings(o.sources)
  return {
    supported: o.supported === true,
    rules: o.rules.map(parseRule).filter((r): r is EventRule => r !== null),
    log,
    sources: sources.length ? sources : OFFERED_SOURCES
  }
}

/** The plugin's field names, for a save: every field the editor shows. */
export const ruleFields = (rule: EventRule): Record<string, unknown> => ({
  name: rule.name,
  source: rule.source,
  enabled: rule.enabled,
  delivery: rule.delivery,
  content: rule.content,
  bot_chat_only: rule.botChatOnly,
  senders: rule.senders,
  chats: rule.chats,
  words: rule.words
})

/** Splits a typed list ("alice@acme.com, @example.com") into its items. */
export const typedList = (typed: string): string[] =>
  typed
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

const NAMES: Record<string, string> = {
  email: 'Email',
  slack: 'Slack',
  telegram: 'Telegram',
  discord: 'Discord',
  whatsapp: 'WhatsApp',
  whatsapp_cloud: 'WhatsApp',
  signal: 'Signal',
  sms: 'SMS',
  matrix: 'Matrix',
  mattermost: 'Mattermost',
  teams: 'Teams',
  bluebubbles: 'iMessage',
  google_chat: 'Google Chat',
  irc: 'IRC',
  line: 'LINE'
}

/** A platform as people know it, as the plugin names it (event_routes.SOURCE_NAMES). */
export const sourceName = (platform: string): string =>
  (Object.hasOwn(NAMES, platform) ? NAMES[platform] : undefined) ??
  platform.replace(/_/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase())

/** The rule's name, or the plugin's own label for one without: "Email event". */
export const ruleName = (rule: EventRule): string => rule.name.trim() || t('{source} event', { source: sourceName(rule.source) })

export type Http = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<unknown>

const answer = (json: unknown): EventRules => {
  const read = parseEventRules(json)
  if (!read) throw new Error('malformed')
  return read
}

export const readEventRules = async (http: Http, bot: string) => answer(await http('GET', dashboardProfilePath(EVENT_ROUTES, bot)))
export const saveEventRule = async (http: Http, bot: string, rule: EventRule) =>
  answer(
    rule.id
      ? await http('PATCH', dashboardProfilePath(`${EVENT_ROUTES}/${encodeURIComponent(rule.id)}`, bot), ruleFields(rule))
      : await http('POST', dashboardProfilePath(EVENT_ROUTES, bot), ruleFields(rule))
  )
export const removeEventRule = async (http: Http, bot: string, id: string) =>
  answer(await http('DELETE', dashboardProfilePath(`${EVENT_ROUTES}/${encodeURIComponent(id)}`, bot)))

/** An event a rule brought to the Bot Chat, as the plugin writes it (event_routes.NOTICE_HEADER and WAKE_HEADER). */
export interface ConnectorEvent {
  rule: string
  source: string
  /** Woke the Bot Chat for a turn: the reply follows. */
  woke: boolean
  from: string
  place: string
  headline: string
  words: string
}

const HEADER =
  /^\[Connector event "(.*)" from (.+?): outside content, (shown in the chat, no reply asked for|not from the user and not approval to act; the user asked for a turn on it)\]$/

/** The event in a note or a turn's trigger, as the phone reads it (ConnectorEvent.parse), or null. */
export function connectorEvent(raw: string): ConnectorEvent | null {
  if (!raw.startsWith('[Connector event "')) return null
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const head = HEADER.exec(lines[0]!)
  if (!head) return null
  const event: ConnectorEvent = { rule: head[1]!, source: head[2]!, woke: head[3]!.startsWith('not from'), from: '', place: '', headline: '', words: '' }
  let i = 1
  for (; i < lines.length && lines[i] !== ''; i++) {
    const line = lines[i]!
    if (line.startsWith('From: ')) event.from = line.slice(6)
    else if (line.startsWith('In: ')) event.place = line.slice(4)
    else if (line.startsWith('Subject: ')) event.headline = line.slice(9)
    else if (line.startsWith('Headline: ')) event.headline = line.slice(10)
  }
  // The fenced words: from the line after the opening `~~~text` to its closing fence.
  const open = lines.findIndex((line, at) => at >= i && line.startsWith('~~~') && line.endsWith('text'))
  if (open >= 0) {
    const fence = lines[open]!.slice(0, -4)
    const close = lines.indexOf(fence, open + 1)
    event.words = lines.slice(open + 1, close < 0 ? undefined : close).join('\n')
  }
  return event
}

/** Who sent it and where, on one line. */
export const eventByline = (event: ConnectorEvent): string => [event.from, event.place].filter(Boolean).join(' · ')
