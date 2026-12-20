/**
 * The Share with a guest sheet's target while the shown dashboard has not moved.
 *
 * A share opened from the shown dashboard's bot menu is dropped the moment `statusUrl`
 * changes (before the close effect runs), so the sheet never draws a frame with the other
 * dashboard's roster. A share opened for another combined dashboard keeps its own host's
 * roster: its target may differ from the shown dashboard.
 */
export interface GuestShareTarget {
  host: string
  /** Opened from the shown dashboard's menu (not another combined dashboard's). */
  shown: boolean
}

export function liveGuestShare<T extends GuestShareTarget>(share: T | null, statusUrl: string): T | null {
  if (!share) return null
  return share.shown && share.host !== statusUrl ? null : share
}
