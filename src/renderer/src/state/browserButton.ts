/**
 * Where the chat header's Browser button opens the bot's browser (desktop
 * issue 1155): beside the chat, the side panel's Browser tab, or in the
 * browser's own window. Settings › Browser & this computer picks it, for the
 * app, on this computer. Beside the chat is the default: there the bot reads
 * the page on screen with each message, which the browser's own window
 * doesn't offer a chat to send (Eric, 2026-12-03).
 */
import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { BrowserBot } from '../../../shared/sharedBrowser'

export type BrowserOpens = 'beside' | 'window'

const KEY = 'conduit.browserButtonOpens'
/** Said in this window when the choice changes here; another window hears the storage event. */
const CHANGED = 'conduit:browser-opens'

export function readBrowserOpens(): BrowserOpens {
  try {
    return localStorage.getItem(KEY) === 'window' ? 'window' : 'beside'
  } catch {
    return 'beside'
  }
}

export function writeBrowserOpens(opens: BrowserOpens): void {
  try {
    if (opens === 'window') localStorage.setItem(KEY, 'window')
    else localStorage.removeItem(KEY)
  } catch {
    // Kept for this window only.
  }
  window.dispatchEvent(new Event(CHANGED))
}

/** The choice, kept as it changes in this window or another. */
export function useBrowserOpens(): BrowserOpens {
  const [opens, setOpens] = useState(readBrowserOpens)
  useEffect(() => {
    const read = () => setOpens(readBrowserOpens())
    const onStorage = (e: StorageEvent) => (e.key === null || e.key === KEY) && read()
    window.addEventListener(CHANGED, read)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGED, read)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return opens
}

/** The header's Browser button: shows or hides the browser beside the chat, or opens its own window. */
export function browserHeaderButton(opens: BrowserOpens, bot: BrowserBot, beside: { shown: boolean; show: (shown: boolean) => void }) {
  if (opens === 'window')
    return { label: t('Open Browser in Its Own Window'), onClick: () => window.conduit.browser.openWindow(bot) }
  return { label: beside.shown ? t('Hide Browser') : t('Show Browser'), on: beside.shown, onClick: () => beside.show(!beside.shown) }
}
