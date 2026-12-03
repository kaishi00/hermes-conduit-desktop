import { QUICK_ASK_HEIGHT } from '../../../shared/quickAsk'

/** What the picker needs from the Quick Ask window it measures in. */
export interface GrowingWindow {
  readonly innerHeight: number
  addEventListener: (type: 'resize', listener: () => void) => void
  removeEventListener: (type: 'resize', listener: () => void) => void
}

export interface PickerActions {
  /** Whether this is still the window to open the menu in: shown and focused. */
  ready: () => boolean
  /** Opens the menu where the chip is now. */
  measure: () => void
  /** The window went away first (a hide, a new question): the picker closes. */
  drop: () => void
}

/**
 * Where the chip is, once the window can show the menu at its full height (main/quickAsk.ts):
 * opening the menu grows the window upward from the field, so a chip measured before the growth
 * puts the menu a growth too low (issue 1099). At the full height nothing grows, so it measures at
 * once; otherwise the window's own resize is waited for, with a timeout in case none comes.
 * Answers the cancel, which drops a measure still waiting.
 */
export function measurePickerChip(win: GrowingWindow, actions: PickerActions, waitMs = 200): () => void {
  if (win.innerHeight >= QUICK_ASK_HEIGHT) {
    actions.measure()
    return () => {}
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    win.removeEventListener('resize', once)
    clearTimeout(timer)
  }
  const once = () => {
    cancel()
    if (actions.ready()) actions.measure()
    else actions.drop()
  }
  win.addEventListener('resize', once)
  timer = setTimeout(once, waitMs)
  return cancel
}
