/**
 * Settings › Keys & Quick Ask › Enter sends, the phone's Return key switch
 * (Settings > Keyboard, "Return key sends"; issue 1065). On, Enter sends and
 * Shift+Enter starts a new line; off, Enter starts a new line. ⌘Enter on a
 * Mac, Ctrl+Enter elsewhere, sends whatever it says, as ⌘Return does on the
 * phone. A word an input method is still composing keeps its Enter, and a
 * suggestion list over the field keeps a highlighted Enter (Composer.tsx).
 * Kept on this computer and shared by every window, as the phone's switch is
 * per device.
 */
import { useEffect, useState } from 'react'

const KEY = 'conduit.enterSends'

export function readEnterSends(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

/** Fired in this window when the switch changes here: a storage event reaches only the other windows. */
export const ENTER_SENDS_EVENT = 'conduit:enter-sends'

export function saveEnterSends(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, 'off')
  } catch {
    // On next time.
  }
  window.dispatchEvent(new Event(ENTER_SENDS_EVENT))
}

/** The switch, following a change made here or in another window. */
export function useEnterSends(): boolean {
  const [on, setOn] = useState(readEnterSends)
  useEffect(() => {
    const follow = (event: Event) => {
      const key = event instanceof StorageEvent ? event.key : KEY
      if (key === KEY || key === null) setOn(readEnterSends())
    }
    window.addEventListener('storage', follow)
    window.addEventListener(ENTER_SENDS_EVENT, follow)
    return () => {
      window.removeEventListener('storage', follow)
      window.removeEventListener(ENTER_SENDS_EVENT, follow)
    }
  }, [])
  return on
}

export type EnterPress = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'isComposing'>

/** ⌘ alone on a Mac, Ctrl alone elsewhere: the command key Enter is pressed with. */
export const commandHeld = (event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>, mac: boolean): boolean =>
  mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey

/** Whether this key press sends the message; anything else Enter does stays the field's own (a new line). */
export function enterSendsNow(event: EnterPress, enterSends: boolean, mac: boolean): boolean {
  if (event.key !== 'Enter' || event.isComposing || event.altKey) return false
  if (commandHeld(event, mac)) return !event.shiftKey
  if (event.metaKey || event.ctrlKey || event.shiftKey) return false
  return enterSends
}

/** The keys that send, for tooltips and the Keyboard Shortcuts sheet. */
export function sendKeyGlyphs(enterSends: boolean, mac: boolean): string[] {
  if (enterSends) return [mac ? '↩' : 'Enter']
  return mac ? ['⌘↩'] : ['Ctrl+Enter']
}
