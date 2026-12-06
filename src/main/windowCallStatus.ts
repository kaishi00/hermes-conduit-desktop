/**
 * The Live call window's status, for every window that runs the Shell (issue
 * #1385): each keeps a `windowCalling` mirror that gates its Call pill, a
 * saved call's Resume, an answered ring and the wake phrases, so a call
 * running in the Live call window must reach all of them, and not the main
 * window alone. A chat window of its own, Quick Ask and the wake listener's
 * page run no Shell and keep no mirror, so nothing is sent there. Kept free
 * of Electron so which windows hear it is tested alone.
 */

/** A window as this needs it: the main process's BrowserWindow, or a stand-in in a test. */
export interface ShellWindow {
  isDestroyed(): boolean
  readonly webContents: { readonly id: number; isDestroyed(): boolean; send: (channel: string, payload: unknown) => void }
}

/** A page as the answer needs it, with or without a window around it. */
export interface CallStatusPage {
  isDestroyed(): boolean
  send: (channel: string, payload: unknown) => void
}

/**
 * Tells `calling` on `channel` to the main window and every dashboard window,
 * `dashboards` holding the dashboard pages' ids; a window that is gone, or
 * whose page is, is skipped. Returns the windows it reached, the main window
 * first.
 */
export function tellWindowsRunningTheShell(
  windows: readonly ShellWindow[],
  dashboards: ReadonlySet<number>,
  main: ShellWindow | null,
  channel: string,
  calling: boolean
): ShellWindow[] {
  const told: ShellWindow[] = []
  const alive = (window: ShellWindow) => !window.isDestroyed() && !window.webContents.isDestroyed()
  const tell = (window: ShellWindow) => {
    window.webContents.send(channel, calling)
    told.push(window)
  }
  if (main && alive(main)) tell(main)
  for (const window of windows) {
    if (window === main || !alive(window) || !dashboards.has(window.webContents.id)) continue
    tell(window)
  }
  return told
}

/**
 * The answer to a window that opened or reloaded while the call runs, which
 * missed the status: the state now, sent on the channel the changes come on,
 * so it lands after every one sent before and a newer start or end after it
 * still wins. Nothing goes to a page that is gone.
 */
export function answerWindowCallState(page: CallStatusPage, channel: string, calling: boolean): boolean {
  if (page.isDestroyed()) return false
  page.send(channel, calling)
  return true
}
