/**
 * The chat windows that come back when Conduit opens again after a quit
 * (issue 931, Eric 2026-11-30): each chat that had a window of its own,
 * with the place its window had, kept in open-chat-windows.json. Pure, so
 * the main process and the tests share it.
 */
import type { ChatWindowRequest } from './ipc'
import { CHAT_WINDOW_LIMIT, onTopKey } from './chatWindows'
import { readPlace, type WindowPlace } from './windowPlaces'

/** A chat window to open again: its chat, on its dashboard and bot, and where its window was. */
export interface ReopenEntry {
  chat: ChatWindowRequest & { host: string }
  place?: WindowPlace
}

/**
 * What of a window's chat is kept: the chat, its bot, its dashboard and the
 * names it opens with. Not the Live call shortcut's window (a call isn't
 * started again), a docked pane, a draft or a fresh chat. Null for those.
 */
export function keptChat(chat: ChatWindowRequest): ReopenEntry['chat'] | null {
  if (!chat.id || !chat.host || chat.call || chat.docked || chat.fresh) return null
  return {
    id: chat.id,
    host: chat.host,
    ...(chat.profile ? { profile: chat.profile } : {}),
    ...(chat.title ? { title: chat.title } : {}),
    ...(chat.author ? { author: chat.author } : {}),
    ...(chat.botChat ? { botChat: true } : {})
  }
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** The stored list, each chat once, at most as many as can have windows; anything else in the file is left out. */
export function readReopenEntries(value: unknown): ReopenEntry[] {
  if (!Array.isArray(value)) return []
  const entries: ReopenEntry[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = (item as { chat?: unknown }).chat as Record<string, unknown> | null | undefined
    if (!raw || typeof raw !== 'object') continue
    const id = str(raw.id)
    const host = str(raw.host)
    if (!id || !host) continue
    const chat = keptChat({
      id,
      host,
      profile: str(raw.profile),
      title: str(raw.title),
      author: str(raw.author),
      ...(raw.botChat === true ? { botChat: true } : {}),
      ...(raw.call === true ? { call: true } : {})
    })
    if (!chat) continue
    const place = readPlace((item as { place?: unknown }).place)
    entries.push({ chat, ...(place ? { place } : {}) })
  }
  return oncePerChat(entries)
}

/** Each chat once (its first), at most CHAT_WINDOW_LIMIT. */
function oncePerChat(entries: readonly ReopenEntry[]): ReopenEntry[] {
  const seen = new Set<string>()
  const kept: ReopenEntry[] = []
  for (const entry of entries) {
    const key = onTopKey(entry.chat)
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(entry)
    if (kept.length >= CHAT_WINDOW_LIMIT) break
  }
  return kept
}

/**
 * What the next launch reopens: the windows open now, then the ones this
 * launch hasn't reopened yet (their dashboard wasn't opened) while that
 * dashboard is still saved.
 */
export function forNextLaunch(open: readonly ReopenEntry[], waiting: readonly ReopenEntry[], savedHosts: readonly string[]): ReopenEntry[] {
  return oncePerChat([...open, ...waiting.filter(entry => savedHosts.includes(entry.chat.host))])
}

/** The waiting windows whose dashboard can have chat windows now (the one on screen or a combined one kept beside it), and the rest. */
export function dueNow(waiting: readonly ReopenEntry[], dashboards: readonly string[]): { due: ReopenEntry[]; rest: ReopenEntry[] } {
  const due: ReopenEntry[] = []
  const rest: ReopenEntry[] = []
  for (const entry of waiting) (dashboards.includes(entry.chat.host) ? due : rest).push(entry)
  return { due, rest }
}
