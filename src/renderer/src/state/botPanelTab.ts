/**
 * The side panel's tab, remembered per bot on this computer (Eric, 2026-12-05): Furina can stay on
 * Browser while Raiden shows Work, and moving between them brings each one's back. Closed is
 * remembered too. A bot never set keeps whatever the panel shows as it opens. The main window and
 * a chat's own window share it.
 */
/** The side panel's tabs: the bot's Work, In This Chat, the chat's Files and the bot's browser. */
export type PanelTab = 'work' | 'chat' | 'files' | 'browser'

const KEY = 'conduit.panelTabByBot'
/** Bots kept, the most recently picked last; older ones are forgotten past this. */
const MOST = 200
const TABS = ['work', 'chat', 'files', 'browser'] as const satisfies readonly PanelTab[]
// Every tab is listed: a tab missing here would read as never set.
type Unlisted = Exclude<PanelTab, (typeof TABS)[number]>
const everyTabListed: [Unlisted] extends [never] ? true : never = true
void everyTabListed

/** The bot a choice belongs to: its dashboard and profile, as the shared browser's bot is. */
export function botPanelKey(host: string | null | undefined, profile: string | null | undefined): string | null {
  return host ? `${host}\n${profile || 'default'}` : null
}

type Stored = Record<string, PanelTab | 'closed'>

function readAll(): Stored {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Stored) : {}
  } catch {
    return {}
  }
}

/** The bot's tab, null for closed, or undefined when it was never set (or its choice can't be read). */
export function readBotPanelTab(key: string | null): PanelTab | null | undefined {
  if (!key) return undefined
  const value = readAll()[key]
  if (value === 'closed') return null
  return (TABS as readonly string[]).includes(value as string) ? (value as PanelTab) : undefined
}

export function writeBotPanelTab(key: string | null, tab: PanelTab | null): void {
  if (!key) return
  const all = readAll()
  const value = tab ?? 'closed'
  if (all[key] === value) return
  delete all[key]
  all[key] = value
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - MOST))) delete all[old]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Kept for this window only.
  }
}
