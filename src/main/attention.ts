/**
 * A notification posted while Conduit isn't in front asks for attention, as
 * Hermes' own desktop app does: the Mac's Dock icon bounces, Windows flashes
 * the taskbar button, and Linux sets the urgency hint where the desktop shows
 * it (Electron's flashFrame). It stops once any Conduit window comes forward.
 * No setting: it's what a desktop app does (Eric, 2026-12-11). The Allow
 * pop-up's own flash (pcControl.ts) is separate.
 */

/** The part of a BrowserWindow this needs. */
export interface AttentionWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  flashFrame(flag: boolean): void
}

export class Attention<W extends AttentionWindow> {
  private readonly flashing = new Set<W>()

  constructor(
    /** Whether a Conduit window has the focus: nothing to ask for then. */
    private readonly anyFocused: () => boolean,
    /** The main window, which asks for a notification whose own window can't (hidden, or none). */
    private readonly main: () => W | null,
    /** The Mac's bounce is the app's, not a window's: a hidden window (closed to the menu bar) still asks for it. */
    private readonly appWide = process.platform === 'darwin'
  ) {}

  /**
   * A notification from `from` (the window whose page posted it, if any) was shown. That window flashes, so on
   * Windows the button that brings its chat back is the one that flashes; a hidden one has no button, so the
   * main window does.
   */
  ask(from: W | null): void {
    if (this.anyFocused()) return
    const main = this.main()
    const target = shown(from) ? from : shown(main) ? main : this.appWide ? [from, main].find(alive) ?? null : null
    if (!target) return
    target.flashFrame(true)
    this.flashing.add(target)
  }

  /** Conduit came forward: every window still flashing stops (Windows keeps flashing one that wasn't the one focused). */
  clear(): void {
    for (const window of this.flashing) if (!window.isDestroyed()) window.flashFrame(false)
    this.flashing.clear()
  }
}

const alive = <W extends AttentionWindow>(window: W | null): window is W => !!window && !window.isDestroyed()
const shown = <W extends AttentionWindow>(window: W | null): window is W => alive(window) && (window.isVisible() || window.isMinimized())
