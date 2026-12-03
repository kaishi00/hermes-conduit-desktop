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
 * once; otherwise the window's own resize is waited for, and only the one that leaves it at the
 * full height counts as the growth. The timeout measures anyway, for a growth that never comes.
 * Answers the cancel, which drops a measure still waiting.
 */
export function measurePickerChip(win: GrowingWindow, actions: PickerActions, waitMs = 200): () => void {
  if (win.innerHeight >= QUICK_ASK_HEIGHT) {
    actions.measure()
    return () => {}
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const still = () => {
    win.removeEventListener('resize', grown)
    clearTimeout(timer)
  }
  /** A resize below the full height is some other change: the growth is still to come. */
  const grown = () => {
    if (win.innerHeight < QUICK_ASK_HEIGHT) return
    still()
    if (actions.ready()) actions.measure()
    else actions.drop()
  }
  /** No growth came: where the chip is now, with the window's height as it is. */
  const later = () => {
    still()
    if (actions.ready()) actions.measure()
    else actions.drop()
  }
  win.addEventListener('resize', grown)
  timer = setTimeout(later, waitMs)
  return still
}
