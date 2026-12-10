/**
 * Filter › Sources › Show in Chats, after the phone's (V2ChatsView
 * sourcesShownMenu, HiddenChatSources; issue 3483): every source ticked to
 * start, and the ones the person unticks (Telegram and iMessage read in their
 * own apps, say) leave the Chats list. Kept on this computer per dashboard and
 * profile, as hidden projects are. Conduit's own chats, voice and scheduled
 * runs aren't offered: they have filters of their own and aren't another app's.
 */
import { SOURCE_ORDER, type ChatSource } from './chatSources'
import { hiddenProjectsSlot } from './hiddenProjects'

const KEY = 'conduit.hiddenChatSources'
export const HIDDEN_SOURCES_KEY = KEY

type Stored = Record<string, string[]>

/** Whether a source can be hidden: a platform's or another program's. */
export const offersSource = (source: ChatSource): boolean => !['chat', 'voice', 'voice_job', 'cron'].includes(source)

function readAll(): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Stored) : {}
  } catch {
    return {}
  }
}

const known = (ids: unknown): ChatSource[] =>
  Array.isArray(ids) ? SOURCE_ORDER.filter(source => offersSource(source) && ids.includes(source)) : []

/** The sources hidden on a dashboard's profile, in the filter's order. */
export function readHiddenSources(host: string, profile: string): ChatSource[] {
  return known(readAll()[hiddenProjectsSlot(host, profile)])
}

/** Every dashboard's and profile's choice, read once for a whole list: All asks each row's own profile. */
export function hiddenSourcesReader(): (host: string, profile: string) => ReadonlySet<ChatSource> {
  const all = readAll()
  const cache = new Map<string, ReadonlySet<ChatSource>>()
  return (host, profile) => {
    const slot = hiddenProjectsSlot(host, profile)
    let set = cache.get(slot)
    if (!set) cache.set(slot, (set = new Set(known(all[slot]))))
    return set
  }
}

export function writeHiddenSources(host: string, profile: string, sources: readonly ChatSource[]): void {
  try {
    const all = readAll()
    const kept = known(sources)
    if (kept.length) all[hiddenProjectsSlot(host, profile)] = kept
    else delete all[hiddenProjectsSlot(host, profile)]
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Kept for this window only.
  }
}

/** What the menu offers: the other apps' sources the chats shown come from, and the hidden ones, so they can be ticked again. */
export function offeredSources(shown: readonly ChatSource[], hidden: ReadonlySet<ChatSource>): ChatSource[] {
  return SOURCE_ORDER.filter(source => offersSource(source) && (shown.includes(source) || hidden.has(source)))
}

/**
 * Whether a chat leaves the list: a pinned chat stays, so does a wait while
 * Needs approval is chosen, and so does a chat from a source the filter
 * chose, since choosing it asks for it.
 */
export function hidesSource(source: ChatSource, pinned: boolean, listedWait: boolean, chosen: boolean, hidden: ReadonlySet<ChatSource>): boolean {
  return !pinned && !listedWait && !chosen && hidden.has(source)
}
