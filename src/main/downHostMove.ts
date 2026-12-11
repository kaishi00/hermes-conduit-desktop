/**
 * A combined dashboard on screen that's down doesn't lock the group out (hermes-conduit issue 3898): the group's others
 * connect beside it anyway (KeptHosts.sync), and once one of them is open the main window opens it in the down one's
 * place, the way the phone does. The one left behind is kept beside it like any other, down and tried again on the long
 * backoff, with how it's doing under its name.
 */

import type { ConnectionPhase } from '../shared/ipc'

/** How long one that was open this visit stays down before the window leaves it: a Hermes restart takes a few seconds. */
export const DOWN_BEFORE_MOVING_MS = 20_000

export interface DownHostState {
  /** The host on screen, and its connection's phase. */
  shown: string | null
  phase: ConnectionPhase
  /** Whether it was open since it came on screen (a launch, a switch); one that never was moves at once. */
  openedThisVisit: boolean
  /** When it went down, while it's down. */
  downSince: number | null
  now: number
  /** The combined group, in the saved order. */
  combined: string[]
  /** Hosts with a dashboard window of their own: they stay there. */
  windowed: string[]
  /** Whether a kept host's connection is open now. */
  keptOpen: (url: string) => boolean
}

/** The host to open in the down one's place, how long to wait before asking again, or nothing to do. */
export function hostToOpenInstead(state: DownHostState): { open: string } | { waitMs: number } | null {
  const { shown, phase, combined } = state
  if (!shown || phase !== 'reconnecting' || combined.length < 2 || !combined.includes(shown)) return null
  const open = combined.find(url => url !== shown && !state.windowed.includes(url) && state.keptOpen(url))
  if (!open) return null
  if (state.openedThisVisit) {
    const down = state.now - (state.downSince ?? state.now)
    if (down < DOWN_BEFORE_MOVING_MS) return { waitMs: DOWN_BEFORE_MOVING_MS - down }
  }
  return { open }
}
