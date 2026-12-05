/**
 * Chat categories, after the phone's ChatCategories (issue 3658): folders the person makes for their chats, such
 * as Home and Work, across every profile on a host. With no chat filed the chat list is as before, newest first by
 * day; once one is, each category is a heading under Pinned, its chats newest first, and the chats in none keep
 * their day sections under it (Eric, 2026-12-01).
 *
 * A category is its name, matched in any case, as bot categories are, and exists while a chat is in it. Hermes
 * keeps no field for it on a chat, so the filing is kept per host under each chat's profile and pin id (its lineage
 * root, so a compacted chat keeps it), with the headings' order, and synced as `chats.categories`, which the phone
 * reads and writes too: `{ order: ['Work'], chats: { default: { '<pin id>': 'Work' } } }`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { arrange, cleanOrder } from './botOrder'
import { categoryKey, cleanName, movingCategory, renamingCategory, sameCategory } from './botCategories'
import { installationId, PREFS_PATH } from './pinnedOrder'

export const CHAT_CATEGORIES_SYNC_KEY = 'chats.categories'
const STORAGE = 'conduit.chatCategories'

export interface ChatCategories {
  /** The headings' order, by name. */
  order: string[]
  /** Profile to pin id to category name. */
  chats: Record<string, Record<string, string>>
}

export const NO_CHAT_CATEGORIES: ChatCategories = { order: [], chats: {} }

interface FileableRow {
  id: string
  profile?: string
  lineageRoot?: string
}

const profileOf = (row: { profile?: string }) => row.profile || 'default'
/** The id a chat is filed under: its lineage root, else its own. */
export const pinIdOf = (row: FileableRow) => row.lineageRoot || row.id
const idsOf = (row: FileableRow) => [...new Set([pinIdOf(row), row.id])]

/** From a synced or saved value: names cleaned, blank ones dropped. */
export function cleanChatCategories(value: unknown): ChatCategories {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return NO_CHAT_CATEGORIES
  const raw = value as { order?: unknown; chats?: unknown }
  const chats: Record<string, Record<string, string>> = {}
  if (raw.chats && typeof raw.chats === 'object' && !Array.isArray(raw.chats)) {
    for (const [profile, filed] of Object.entries(raw.chats as Record<string, unknown>)) {
      if (!profile || !filed || typeof filed !== 'object' || Array.isArray(filed)) continue
      const names: Record<string, string> = {}
      for (const [id, name] of Object.entries(filed as Record<string, unknown>)) {
        const clean = cleanName(name)
        if (id && clean) names[id] = clean
      }
      if (Object.keys(names).length) chats[profile] = names
    }
  }
  const order = cleanOrder(Array.isArray(raw.order) ? raw.order.map(cleanName).filter(Boolean) : [])
  return { order, chats }
}

export const isEmptyChatCategories = (c: ChatCategories) => !c.order.length && !Object.keys(c.chats).length

/** The profile key a row's filings are kept under: one already kept that names its profile in any case, else its own. */
function profileKey(categories: ChatCategories, profile: string): string {
  return Object.keys(categories.chats).find(p => p.toLowerCase() === profile.toLowerCase()) ?? profile
}

/** The category a row is filed under, found by its lineage root or its own id, in its own profile. */
export function chatCategoryOf(categories: ChatCategories, row: FileableRow): string | null {
  const filed = categories.chats[profileKey(categories, profileOf(row))]
  if (!filed) return null
  for (const id of idsOf(row)) if (filed[id]) return filed[id]!
  return null
}

/** A row filed under `name` (null: taken out), under its pin id, any other id it was kept under dropped. */
export function filingChat(categories: ChatCategories, row: FileableRow, name: string | null): ChatCategories {
  const profile = profileKey(categories, profileOf(row))
  const filed = { ...(categories.chats[profile] ?? {}) }
  for (const id of idsOf(row)) delete filed[id]
  const clean = cleanName(name)
  if (clean) filed[pinIdOf(row)] = clean
  const chats = { ...categories.chats }
  if (Object.keys(filed).length) chats[profile] = filed
  else delete chats[profile]
  return { order: categories.order, chats }
}

/** Every category a chat is in, in the headings' order (the rest by name): a chat's Category menu. */
export function chatCategoryNames(categories: ChatCategories): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const name of Object.values(categories.chats).flatMap(Object.values).sort((a, b) => a.localeCompare(b))) {
    if (seen.has(categoryKey(name))) continue
    seen.add(categoryKey(name))
    names.push(name)
  }
  return arrange(names, categories.order, n => n)
}

export interface ChatCategoryHeading<T> {
  name: string
  key: string
  rows: T[]
}

/** The headings for `rows` (in list order) in the saved order, and the rows in none; no headings when nothing is filed. */
export function chatCategorySections<T extends FileableRow>(rows: readonly T[], categories: ChatCategories): { headings: ChatCategoryHeading<T>[]; unfiled: T[] } {
  if (!Object.keys(categories.chats).length) return { headings: [], unfiled: [...rows] }
  const names: string[] = []
  const buckets = new Map<string, T[]>()
  const unfiled: T[] = []
  for (const row of rows) {
    const name = chatCategoryOf(categories, row)
    if (!name) {
      unfiled.push(row)
      continue
    }
    const key = categoryKey(name)
    if (!buckets.has(key)) {
      names.push(name)
      buckets.set(key, [])
    }
    buckets.get(key)!.push(row)
  }
  const headings = arrange(names, categories.order, n => n).map(name => ({ name, key: categoryKey(name), rows: buckets.get(categoryKey(name)) ?? [] }))
  return { headings, unfiled }
}

/** After a rename (`to`) or delete (null) of `old`: every chat it holds, in every profile, refiled; a renamed heading keeps its place. */
export function refilingChats(categories: ChatCategories, old: string, to: string | null): ChatCategories {
  const clean = cleanName(to)
  const chats: Record<string, Record<string, string>> = {}
  for (const [profile, filed] of Object.entries(categories.chats)) {
    const next: Record<string, string> = {}
    for (const [id, name] of Object.entries(filed)) {
      if (!sameCategory(name, old)) next[id] = name
      else if (clean) next[id] = clean
    }
    if (Object.keys(next).length) chats[profile] = next
  }
  const order = clean ? renamingCategory(categories.order, old, clean) : categories.order.filter(n => !sameCategory(n, old))
  return { order, chats }
}

/** After `name` moves one place among the `shown` headings. */
export function movingChatCategory(categories: ChatCategories, name: string, step: -1 | 1, shown: readonly string[]): ChatCategories {
  return { ...categories, order: movingCategory(categories.order, name, step, shown) }
}

/**
 * In-memory fallback for hosts whose last `save()` threw (storage unavailable or quota full):
 * only populated when persistence fails, cleared once a write succeeds or another window writes `storage`.
 */
const unsaved = new Map<string, ChatCategories>()
/** In-memory fallback for hosts whose `markUnsent(host, true)` threw. */
const unsentHosts = new Set<string>()

function load(host: string): ChatCategories {
  if (!host) return NO_CHAT_CATEGORIES
  const kept = unsaved.get(host)
  if (kept) return kept
  try {
    return cleanChatCategories(JSON.parse(localStorage.getItem(`${STORAGE}.${host}`) ?? 'null'))
  } catch {
    return NO_CHAT_CATEGORIES
  }
}

function save(host: string, categories: ChatCategories): void {
  if (!host) return
  try {
    if (isEmptyChatCategories(categories)) localStorage.removeItem(`${STORAGE}.${host}`)
    else localStorage.setItem(`${STORAGE}.${host}`, JSON.stringify(categories))
    unsaved.delete(host)
  } catch {
    // Kept in memory for this window until storage accepts a write or another window writes.
    unsaved.set(host, categories)
  }
}

type Http = (method: 'GET' | 'PUT', path: string, body?: unknown) => Promise<unknown>

/** Sent when another part of this window changed a host's filings; another window hears `storage`. */
const CHANGED = 'conduit:chat-categories-changed'

/** A change the host didn't take (no connection): sent on the next connection instead of being replaced by the synced copy. */
const unsentKey = (host: string) => `${STORAGE}.${host}.unsent`
function markUnsent(host: string, unsent: boolean): void {
  if (!host) return
  if (!unsent) unsentHosts.delete(host)
  try {
    if (unsent) {
      localStorage.setItem(unsentKey(host), '1')
      unsentHosts.delete(host)
    } else localStorage.removeItem(unsentKey(host))
  } catch {
    if (unsent) unsentHosts.add(host)
  }
}
function isUnsent(host: string): boolean {
  if (!host) return false
  if (unsentHosts.has(host)) return true
  try {
    return localStorage.getItem(unsentKey(host)) === '1'
  } catch {
    return false
  }
}

/** Each host's sends, one at a time: an older PUT landing after a newer one would leave the host a step behind. */
const lines = new Map<string, { chain: Promise<void>; waiting: boolean }>()

/** Sends this host's kept filings once the send before it is answered; changes made meanwhile go in that one send. */
function send(host: string, http: Http): void {
  markUnsent(host, true)
  const line = lines.get(host) ?? { chain: Promise.resolve(), waiting: false }
  lines.set(host, line)
  // One already waiting reads the kept copy when it goes, so it carries this change too.
  if (line.waiting) return
  line.waiting = true
  line.chain = line.chain
    .then(async () => {
      line.waiting = false
      const categories = load(host)
      await http('PUT', PREFS_PATH, {
        installation_id: installationId(),
        device: 'Conduit for desktop',
        changes: { [CHAT_CATEGORIES_SYNC_KEY]: isEmptyChatCategories(categories) ? null : categories }
      })
      // Only once the host holds what's kept here: a change made since stays unsent until its own send.
      if (!line.waiting && JSON.stringify(load(host)) === JSON.stringify(categories)) markUnsent(host, false)
    })
    .catch(() => undefined)
}

/**
 * A deleted chat leaves its category, from wherever it was deleted: the list, the open chat's ⋯ menu, the Archived
 * sheet or a chat's own window, which keeps no copy of the filings (the main window reads them again).
 */
export function forgetChatCategory(host: string, row: FileableRow, http: Http): void {
  if (!host) return
  const before = load(host)
  if (!chatCategoryOf(before, row)) return
  const next = filingChat(before, row, null)
  save(host, next)
  send(host, http)
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: { host, categories: next } }))
}

/**
 * This host's chat categories: from this computer, then the host's synced copy once per connection, which wins
 * unless a change made here hasn't reached the host yet; that one is sent instead.
 */
export function useChatCategories(host: string, connected: boolean, http: Http) {
  const [categories, setCategories] = useState<ChatCategories>(() => load(host))
  const latest = useRef(categories)
  latest.current = categories
  const asked = useRef('')
  useEffect(() => {
    const apply = (fresh: ChatCategories) => {
      if (JSON.stringify(fresh) === JSON.stringify(latest.current)) return
      latest.current = fresh
      setCategories(fresh)
    }
    const reload = () => {
      const fresh = load(host)
      latest.current = fresh
      setCategories(fresh)
    }
    reload()
    asked.current = ''
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ host: string; categories: ChatCategories }>).detail
      if (detail?.host === host) apply(detail.categories)
    }
    const stored = (event: StorageEvent) => {
      if (event.key !== `${STORAGE}.${host}`) return
      // Another window persisted a newer copy: let storage take over again.
      unsaved.delete(host)
      reload()
    }
    window.addEventListener(CHANGED, changed)
    window.addEventListener('storage', stored)
    return () => {
      window.removeEventListener(CHANGED, changed)
      window.removeEventListener('storage', stored)
    }
  }, [host])
  useEffect(() => {
    // A lost connection reads the synced copy again on the next one: the phone may have filed chats meanwhile.
    if (!connected) asked.current = ''
    if (!host || !connected || asked.current === host) return
    asked.current = host
    // A change made while away goes out now rather than giving way to the synced copy.
    if (isUnsent(host)) {
      send(host, http)
      return
    }
    let live = true
    const before = JSON.stringify(load(host))
    http('GET', PREFS_PATH).then(
      response => {
        const values = (response as { values?: Record<string, { value?: unknown }> } | null)?.values
        // A change made here while the copy was on its way is newer than it, and has been sent.
        if (!live || JSON.stringify(load(host)) !== before || !values || !(CHAT_CATEGORIES_SYNC_KEY in values)) return
        const synced = cleanChatCategories(values[CHAT_CATEGORIES_SYNC_KEY]?.value)
        save(host, synced)
        setCategories(synced)
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [host, connected, http])
  const set = useCallback(
    (next: ChatCategories) => {
      if (JSON.stringify(next) === JSON.stringify(latest.current)) return
      latest.current = next
      setCategories(next)
      save(host, next)
      window.dispatchEvent(new CustomEvent(CHANGED, { detail: { host, categories: next } }))
      send(host, http)
    },
    [host, http]
  )
  const file = useCallback((row: FileableRow, name: string | null) => set(filingChat(latest.current, row, name)), [set])
  const rename = useCallback((old: string, to: string) => set(refilingChats(latest.current, old, to)), [set])
  const remove = useCallback((name: string) => set(refilingChats(latest.current, name, null)), [set])
  const move = useCallback((name: string, step: -1 | 1, shown: readonly string[]) => set(movingChatCategory(latest.current, name, step, shown)), [set])
  return { categories, set, file, rename, remove, move }
}

export type ChatCategoriesControl = ReturnType<typeof useChatCategories>

/**
 * Chips above the list: a choice kept on this computer, like Chat width, for a list that stays newest first with
 * All, Unread and Active now above it, then a chip per category instead of a heading per category. Headings stay
 * the default (the phone's way).
 */
const CHIPS_KEY = 'conduit.chatCategories.chips'
const CHIP_KEY = 'conduit.chatCategories.chip'

export function readCategoryChips(): boolean {
  try {
    return localStorage.getItem(CHIPS_KEY) === '1'
  } catch {
    return false
  }
}

export function writeCategoryChips(on: boolean): void {
  try {
    localStorage.setItem(CHIPS_KEY, on ? '1' : '0')
  } catch {
    // Kept for this window only.
  }
}

/** The chip chosen, by name; null is All. */
export function readCategoryChip(): string | null {
  try {
    return cleanName(localStorage.getItem(CHIP_KEY)) || null
  } catch {
    return null
  }
}

export function writeCategoryChip(name: string | null): void {
  try {
    if (name) localStorage.setItem(CHIP_KEY, name)
    else localStorage.removeItem(CHIP_KEY)
  } catch {
    // Kept for this window only.
  }
}

/** A category's chip: its chats among the rows given, and how many of them are unread or wait on the person. */
export interface CategoryChip {
  name: string
  key: string
  count: number
  unread: number
  waiting: number
}

/**
 * A chip per category with a chat among `rows`, in the headings' order. A chat that waits counts as waiting, not
 * as unread too, so a chip never counts one chat twice.
 */
export function categoryChips<R extends FileableRow>(
  rows: readonly R[],
  categories: ChatCategories,
  options: { unread: (row: R) => boolean; waiting: (row: R) => boolean }
): CategoryChip[] {
  const { headings } = chatCategorySections(rows, categories)
  return headings.map(heading => {
    let unread = 0
    let waiting = 0
    for (const row of heading.rows) {
      if (options.waiting(row)) waiting++
      else if (options.unread(row)) unread++
    }
    return { name: heading.name, key: heading.key, count: heading.rows.length, unread, waiting }
  })
}

/** Whether a row is filed under `name`, matched in any case. */
export function inChatCategory(categories: ChatCategories, row: FileableRow, name: string): boolean {
  const filed = chatCategoryOf(categories, row)
  return !!filed && sameCategory(filed, name)
}

/** The chip to show as chosen: the one kept, while a chip of that name is offered; else null (All). */
export function chosenCategoryChip(kept: string | null, chips: readonly CategoryChip[]): string | null {
  if (!kept) return null
  return chips.find(chip => sameCategory(chip.name, kept))?.name ?? null
}

/** A chat list section, as ChatList draws it; a category's carries its name. */
export interface CategorizedSection<R> {
  title: string
  rows: R[]
  key: string
  profile?: string
  hidden?: number
  extra?: number
  category?: string
}

/** The newest chats a category's heading lists before Show more, as All's profile sections do. */
export const CATEGORY_PREVIEW_COUNT = 5

/**
 * The list's sections with a heading per category between Pinned and the day sections, the filed chats taken out
 * of those; the sections as they were when nothing listed is filed. Each heading lists its newest few, the open
 * chat kept past them, until Show more (`showsAll`, by the section's `profile`, the key Show more uses).
 */
export function withCategoryHeadings<R extends FileableRow>(
  sections: CategorizedSection<R>[],
  categories: ChatCategories,
  options: { fileable: (row: R) => boolean; showsAll: (key: string) => boolean; openId: string | null; pinnedKey: string }
): CategorizedSection<R>[] {
  const pinned = sections.filter(s => s.key === options.pinnedKey)
  const dated = sections.filter(s => s.key !== options.pinnedKey)
  const { headings } = chatCategorySections(dated.flatMap(s => s.rows).filter(options.fileable), categories)
  if (!headings.length) return sections
  const filed = new Set(headings.flatMap(h => h.rows))
  const categorized = headings.map(heading => {
    const key = `cat:${heading.key}`
    const all = heading.rows
    const over = all.length > CATEGORY_PREVIEW_COUNT
    const capped = over && !options.showsAll(key)
    const rows = capped ? all.filter((row, i) => i < CATEGORY_PREVIEW_COUNT || row.id === options.openId) : all
    return { title: heading.name, rows, key, profile: key, category: heading.name, hidden: capped ? all.length - rows.length : 0, extra: over && !capped ? all.length - CATEGORY_PREVIEW_COUNT : 0 }
  })
  const rest = dated.map(s => ({ ...s, rows: s.rows.filter(r => !filed.has(r)) })).filter(s => s.rows.length)
  return [...pinned, ...categorized, ...rest]
}
