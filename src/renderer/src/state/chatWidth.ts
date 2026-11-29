/**
 * How wide the chat's column runs in a wide window (Settings › Chat width).
 * Comfortable keeps the 780 px column that reads best; Wide takes up to
 * 1040 px, the iPad's widest chat column; Full width takes the whole pane.
 * The transcript, its cards and Work cards, the docks above the composer and
 * the composer all follow `--chat-column` (app.css), so they stay one column.
 * Every window shares the choice, as it shares the text size (desktop#449).
 */
import { keepPlaces } from './chatScale'

export type ChatWidth = 'comfortable' | 'wide' | 'full'

export const CHAT_WIDTHS: readonly ChatWidth[] = ['comfortable', 'wide', 'full']

const WIDTH_KEY = 'conduit.chatWidth'

function asWidth(value: string | null | undefined): ChatWidth {
  return CHAT_WIDTHS.includes(value as ChatWidth) ? (value as ChatWidth) : 'comfortable'
}

export function readChatWidth(): ChatWidth {
  try {
    return asWidth(localStorage.getItem(WIDTH_KEY))
  } catch {
    return 'comfortable'
  }
}

/** Draws the chat at `width` in this window, every transcript on show staying on what it showed. */
export function drawChatWidth(width: ChatWidth): void {
  const root = document.documentElement
  const now = asWidth(root.dataset.chatWidth)
  if (now === width) return
  keepPlaces(() => {
    if (width === 'comfortable') delete root.dataset.chatWidth
    else root.dataset.chatWidth = width
  })
}

/** Draws `width` and keeps it for every window and the next launch. */
export function applyChatWidth(width: ChatWidth): void {
  drawChatWidth(width)
  try {
    if (width === 'comfortable') localStorage.removeItem(WIDTH_KEY)
    else localStorage.setItem(WIDTH_KEY, width)
  } catch {
    // Comfortable next time.
  }
}

/** The width another window just saved, from its `storage` event; null for any other key. */
export function chatWidthFromStorage(event: Pick<StorageEvent, 'key' | 'newValue'>): ChatWidth | null {
  if (event.key !== WIDTH_KEY) return null
  return asWidth(event.newValue)
}

/** Draws the kept width in this window and follows a change another window makes; call the answer to stop. */
export function followChatWidth(): () => void {
  drawChatWidth(readChatWidth())
  const follow = (event: StorageEvent) => {
    const width = chatWidthFromStorage(event)
    if (width !== null) drawChatWidth(width)
  }
  window.addEventListener('storage', follow)
  return () => window.removeEventListener('storage', follow)
}
