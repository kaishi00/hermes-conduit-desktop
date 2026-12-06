/**
 * A dashboard window (Eric, 2026-12-06, from Lyuseefur's eight Hermes): the
 * whole app on one saved Hermes, beside the main window and its dashboard,
 * so each Hermes can have a window of its own. Its page names its Hermes in
 * its hash; the main process reads its calls through that Hermes' kept
 * connection, as a chat window on another dashboard does.
 */
import type { KeptHostState } from './ipc'
import { readPlace, type WindowPlace } from './windowPlaces'

/**
 * Whether the main window's Needs you counts a kept Hermes' waits: only while its kept connection is live
 * (useKeptWaiting). The tray and badge sum leaves out a dashboard window's count by the same rule (windowsWaiting).
 */
export const keptWaitsCounted = (state: KeptHostState): boolean => state === 'live'

/** The page hash a dashboard window opens on. */
export function dashboardWindowHash(url: string): string {
  return `#dashboard=${encodeURIComponent(url)}`
}

/** The Hermes a dashboard window is on, from its page's hash; null for any other page. */
export function dashboardWindowHost(hash: string): string | null {
  const match = /^#dashboard=(.+)$/.exec(hash)
  if (!match) return null
  try {
    const url = decodeURIComponent(match[1]!)
    return /^https?:\/\//i.test(url) ? url : null
  } catch {
    return null
  }
}

/**
 * Which window a dashboard opens in when asked for one of its own: the main window when it's the one on screen there,
 * the window it already has, or a new one while it's saved (and so can be kept connected).
 */
export function dashboardWindowFor(url: string, { shown, open, saved }: { shown: string | null; open: readonly string[]; saved: readonly string[] }): 'main' | 'existing' | 'new' | null {
  if (url === shown) return 'main'
  if (open.includes(url)) return 'existing'
  return saved.includes(url) ? 'new' : null
}

/** A dashboard window to open again at the next launch: its Hermes and where its window was (stage 2b). */
export interface DashboardReopen {
  url: string
  place?: WindowPlace
}

/** Each Hermes once (its first), at most `cap`. */
function oncePerHermes(entries: readonly DashboardReopen[], cap: number): DashboardReopen[] {
  const seen = new Set<string>()
  const kept: DashboardReopen[] = []
  for (const entry of entries) {
    if (seen.has(entry.url)) continue
    seen.add(entry.url)
    kept.push(entry)
    if (kept.length >= cap) break
  }
  return kept
}

/** The stored list (open-dashboard-windows.json): each http(s) Hermes once, at most `cap`; anything else is left out. */
export function readDashboardReopen(value: unknown, cap: number): DashboardReopen[] {
  if (!Array.isArray(value)) return []
  const entries: DashboardReopen[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const url = (item as { url?: unknown }).url
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue
    const place = readPlace((item as { place?: unknown }).place)
    entries.push({ url, ...(place ? { place } : {}) })
  }
  return oncePerHermes(entries, cap)
}

/**
 * What the next launch reopens: the dashboard windows open now, then the ones this launch hasn't reopened yet
 * (Conduit quit before the main window's dashboard opened) while their Hermes is still saved.
 */
export function dashboardWindowsForNextLaunch(open: readonly DashboardReopen[], waiting: readonly DashboardReopen[], saved: readonly string[], cap: number): DashboardReopen[] {
  return oncePerHermes([...open, ...waiting.filter(entry => saved.includes(entry.url))], cap)
}

/**
 * The waiting dashboard windows to open now the main window shows a dashboard: each saved Hermes but the one on
 * screen there, which a window would only repeat. Those two are dropped, not kept for later.
 */
export function dashboardWindowsDue(waiting: readonly DashboardReopen[], shown: string, saved: readonly string[]): DashboardReopen[] {
  return waiting.filter(entry => entry.url !== shown && saved.includes(entry.url))
}

/**
 * What the dashboard windows add to the main window's tray count and app badge: each window's own, but for a Hermes
 * the main window already counts (a combined one live beside it, which its Needs you lists).
 */
export function windowsWaiting(counts: readonly { host: string; waiting: number; badge: number }[], countedByMain: readonly string[]): { waiting: number; badge: number } {
  let waiting = 0
  let badge = 0
  for (const count of counts) {
    if (countedByMain.includes(count.host)) continue
    waiting += count.waiting
    badge += count.badge
  }
  return { waiting, badge }
}
