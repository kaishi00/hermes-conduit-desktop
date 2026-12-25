/**
 * A guest's words that a refused send gave back, by chat, until the box takes them or they're
 * removed. Kept outside the chat's component, which can be closed while its send is on its way. In
 * memory only, as the box's own words are; they go when the owner stops sharing the bot. Conduit on
 * iPhone's twin is GuestSession.unsent.
 */
import { useSyncExternalStore } from 'react'

export interface GuestUnsentWords { id: number; text: string }
interface Kept extends GuestUnsentWords { owner: string; bot: string; chat: string }

let kept: readonly Kept[] = []
let lastId = 0
const listeners = new Set<() => void>()
/** Each chat's own list, the same array until it changes (a store's snapshot must be stable). */
const lists = new Map<string, readonly GuestUnsentWords[]>()
const NONE: readonly GuestUnsentWords[] = []

const placeOf = (owner: string, bot: string, chat: string | null) => JSON.stringify([owner, bot, chat ?? 'new'])

function set(next: readonly Kept[]) {
  if (next.length === kept.length && next.every((row, i) => row === kept[i])) return
  kept = next
  lists.clear()
  for (const listener of listeners) listener()
}

export function unsentWords(owner: string, bot: string, chat: string | null): readonly GuestUnsentWords[] {
  const place = placeOf(owner, bot, chat)
  let list = lists.get(place)
  if (!list) {
    const rows = kept.filter((row) => placeOf(row.owner, row.bot, row.chat) === place)
    lists.set(place, (list = rows.length ? rows : NONE))
  }
  return list
}

export function keepUnsentWords(owner: string, bot: string, chat: string | null, text: string): void {
  if (text.trim()) set([...kept, { id: (lastId += 1), text, owner, bot, chat: chat ?? 'new' }])
}

/** Takes words out, to go in the box or to be thrown away; null when they're gone already. */
export function takeUnsentWords(id: number): string | null {
  const row = kept.find((r) => r.id === id)
  if (!row) return null
  set(kept.filter((r) => r.id !== id))
  return row.text
}

/** A new chat got its id: words refused before it did follow it. */
export function moveUnsentWords(owner: string, bot: string, from: string | null, to: string): void {
  const place = placeOf(owner, bot, from)
  set(kept.map((row) => (placeOf(row.owner, row.bot, row.chat) === place && row.chat !== to ? { ...row, chat: to } : row)))
}

/** An owner left or revoked, or a bot no longer shared, takes its words along. */
export function keepUnsentWordsOnlyFor(owners: readonly { inbox: string; joined: boolean; bots: readonly { id: string }[] }[]): void {
  set(kept.filter((row) => owners.some((o) => o.inbox === row.owner && o.joined && o.bots.some((b) => b.id === row.bot))))
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useUnsentWords = (owner: string, bot: string, chat: string | null) =>
  useSyncExternalStore(subscribe, () => unsentWords(owner, bot, chat))
