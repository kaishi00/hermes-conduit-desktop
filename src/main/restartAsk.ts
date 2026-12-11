/**
 * The one gateway-restart question at a time, across the app's windows (desktop#1588). A window claims the host before
 * it asks, so a `/restart` in another window or another page of the same host finds the question already up and asks
 * nothing; it lets go when the question is answered, or when the window showing it goes. The claim also expires, so a
 * renderer that reloads with its question on screen can't hold the host forever.
 */

/** A question left open much longer than anyone reads one before answering, or a window that went with it up. */
export const RESTART_ASK_MS = 2 * 60_000

interface Ask {
  /** The window holding the claim (a webContents id): it lets go when that window goes. */
  holder: number
  at: number
}

const asks = new Map<string, Ask>()

/** Whether `holder` now holds the question for `host`; false while another window holds a live one. */
export function claimRestartAsk(holder: number, host: string, now = Date.now()): boolean {
  if (!host) return false
  const held = asks.get(host)
  if (held && now - held.at < RESTART_ASK_MS) return false
  asks.set(host, { holder, at: now })
  return true
}

/** The question for `host` was answered (or its window went): the next one may be asked. */
export function releaseRestartAsk(host: string): void {
  asks.delete(host)
}

/** A window went: the questions it was showing go with it. */
export function releaseRestartAsks(holder: number): void {
  for (const [host, ask] of asks) if (ask.holder === holder) asks.delete(host)
}
