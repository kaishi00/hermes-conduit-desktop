/**
 * A dashboard window (Eric, 2026-12-06, from Lyuseefur's eight Hermes): the
 * whole app on one saved Hermes, beside the main window and its dashboard,
 * so each Hermes can have a window of its own. Its page names its Hermes in
 * its hash; the main process reads its calls through that Hermes' kept
 * connection, as a chat window on another dashboard does.
 */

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
