/**
 * The guest app over the full app (Settings > Multiplayer > Shared with you, or a clicked guest notification).
 * It covers the whole window, so whatever else the person asks for since has to take it down: a dashboard's
 * notification clicked under it would open its chat unseen. Words half typed in a guest chat are kept (guestUnsent).
 */
import { useEffect, useState } from 'react'
import { OPEN_GUEST_APP_EVENT } from './guestApp'

const SHOW_DASHBOARD_EVENT = 'conduit:show-dashboard'

/** A dashboard's notification was clicked, and opens something in this window: the guest app goes from over it. */
export const showDashboard = (): void => void window.dispatchEvent(new Event(SHOW_DASHBOARD_EVENT))

/**
 * `rootIsGuest`: the window shows the guest app itself, with no dashboard to put it over. A click there doesn't
 * leave it waiting to cover a dashboard signed in to later.
 */
export function useGuestOver(enabled: boolean, rootIsGuest: boolean): [boolean, (over: boolean) => void] {
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const show = () => setOver(true)
    const hide = () => setOver(false)
    window.addEventListener(OPEN_GUEST_APP_EVENT, show)
    window.addEventListener(SHOW_DASHBOARD_EVENT, hide)
    // A chat asked for from its notification, another window or Quick Ask.
    const off = window.conduit.onOpenChat(hide)
    return () => {
      window.removeEventListener(OPEN_GUEST_APP_EVENT, show)
      window.removeEventListener(SHOW_DASHBOARD_EVENT, hide)
      off()
    }
  }, [enabled])
  useEffect(() => {
    if (rootIsGuest && over) setOver(false)
  }, [rootIsGuest, over])
  return [over, setOver]
}
