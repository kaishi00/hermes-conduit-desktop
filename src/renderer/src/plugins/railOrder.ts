/**
 * The order of the rail's plugin buttons and which are unpinned, as the user
 * left them. Plugin pages sit under Conduit's sections and sort among
 * themselves, by drag or by a button's Move up and Move down, and the rail's
 * menu pins and unpins each one, as it does a section. A button the user
 * hasn't placed comes after the placed ones, in the order its plugin gave.
 * Kept by the item's id, so a page keeps its place across restarts and a
 * plugin turned off and on again.
 */
import { atom } from 'nanostores'
import type { PluginNavItem } from './contributions'

export interface PluginRail {
  /** Item ids in the user's order; ids of items not there now are kept for when they come back. */
  order: readonly string[]
  hidden: readonly string[]
}

const KEY = 'conduit.pluginRail'
const EMPTY: PluginRail = { order: [], hidden: [] }

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [])

function load(): PluginRail {
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as { order?: unknown; hidden?: unknown } | null
    return kept && typeof kept === 'object' ? { order: strings(kept.order), hidden: strings(kept.hidden) } : EMPTY
  } catch {
    return EMPTY
  }
}

export const $pluginRail = atom<PluginRail>(load())

export function setPluginRail(next: PluginRail): void {
  $pluginRail.set(next)
  try {
    if (next.order.length || next.hidden.length) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // A full or refused storage keeps the order for this run only.
  }
}

/** Every plugin page in the rail's order: the placed ones first, then the rest as their plugins gave them. */
export function arrangePluginPages(pages: readonly PluginNavItem[], rail: PluginRail): PluginNavItem[] {
  const at = new Map(rail.order.map((id, index) => [id, index]))
  return pages
    .map((page, index) => ({ page, index }))
    .sort((a, b) => (at.get(a.page.id) ?? Infinity) - (at.get(b.page.id) ?? Infinity) || a.index - b.index)
    .map(each => each.page)
}

/** The buttons the rail shows: the pinned ones, and an unpinned one while its page is open. */
export function shownPluginPages(pages: readonly PluginNavItem[], rail: PluginRail, isOpen: (page: PluginNavItem) => boolean = () => false): PluginNavItem[] {
  const hidden = new Set(rail.hidden)
  return arrangePluginPages(pages, rail).filter(page => !hidden.has(page.id) || isOpen(page))
}

/** `ids` (the shown buttons, in order) with `from` moved before or after `target`, written over the kept order. */
export function movePluginPage(rail: PluginRail, ids: readonly string[], from: string, target: string, position: 'before' | 'after'): PluginRail {
  if (from === target || !ids.includes(from) || !ids.includes(target)) return rail
  const rest = ids.filter(id => id !== from)
  const index = rest.indexOf(target) + (position === 'after' ? 1 : 0)
  const placed = [...rest.slice(0, index), from, ...rest.slice(index)]
  // Ids not shown now (an unpinned page, a plugin turned off) keep their place after the shown ones.
  return { ...rail, order: [...placed, ...rail.order.filter(id => !placed.includes(id))] }
}

/** One step up (-1) or down (1) among the shown buttons; the same rail when it can't move. */
export function nudgePluginPage(rail: PluginRail, ids: readonly string[], id: string, by: -1 | 1): PluginRail {
  const index = ids.indexOf(id)
  const target = ids[index + by]
  if (index < 0 || target === undefined) return rail
  return movePluginPage(rail, ids, id, target, by < 0 ? 'before' : 'after')
}

export function setPluginPagePinned(rail: PluginRail, id: string, pinned: boolean): PluginRail {
  const hidden = rail.hidden.filter(each => each !== id)
  return { ...rail, hidden: pinned ? hidden : [...hidden, id] }
}
