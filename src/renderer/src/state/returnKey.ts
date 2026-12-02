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

export function saveEnterSends(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, 'off')
  } catch {
    // On next time.
  }
}

/** The switch, following a change another window makes. */
export function useEnterSends(): boolean {
  const [on, setOn] = useState(readEnterSends)
  useEffect(() => {
    const follow = (event: StorageEvent) => {
      if (event.key === KEY || event.key === null) setOn(readEnterSends())
    }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [])
  return on
}

type EnterPress = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'isComposing'>

/** Whether this key press sends the message; anything else Enter does stays the field's own (a new line). */
export function enterSendsNow(event: EnterPress, enterSends: boolean, mac: boolean): boolean {
  if (event.key !== 'Enter' || event.isComposing || event.altKey) return false
  const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (command) return !event.shiftKey
  if (event.metaKey || event.ctrlKey || event.shiftKey) return false
  return enterSends
}

/** The keys that send, for tooltips and the Keyboard Shortcuts sheet. */
export function sendKeyGlyphs(enterSends: boolean, mac: boolean): string[] {
  if (enterSends) return [mac ? '↩' : 'Enter']
  return mac ? ['⌘↩'] : ['Ctrl+Enter']
}
