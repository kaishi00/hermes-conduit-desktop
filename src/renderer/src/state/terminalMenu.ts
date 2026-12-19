/** Menu actions a terminal's tab bar takes itself (TerminalTabs' `terminal-menu` event). */
export const TERMINAL_MENU_ACTIONS: ReadonlySet<string> = new Set(['search', 'text-bigger', 'text-smaller', 'text-normal'])

/**
 * Where a terminal menu action goes for the focused element.
 *
 * Folder Code's tab bar (and a resumed terminal) take their own actions through the
 * `terminal-menu` event. The resume screen draws no tab bar of its own: when one of
 * its header buttons has focus, the action still goes to its terminal when one is
 * shown, and `consumed` keeps search and text size from opening chat search or
 * changing the app's scale. Other actions leave to the app as everywhere else.
 */
export function terminalMenuRoute(active: Element | null, action: string): { target: Element | null; consumed: boolean } {
  const terminal = active?.closest('.bench-code .bench-drawer, .code-resume-terminal')
  if (terminal) return { target: terminal, consumed: false }
  const resume = active?.closest('.code-resume-page')
  if (resume && TERMINAL_MENU_ACTIONS.has(action)) return { target: resume.querySelector('.code-resume-terminal'), consumed: true }
  return { target: null, consumed: false }
}
