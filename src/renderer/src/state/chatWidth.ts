/**
 * How wide the chat's column runs in a wide window (Settings › Chat width).
 * Auto, the default, grows with the pane: 780 px until the pane passes about
 * 975 px, then 80% of it, up to 1320 px (desktop#1156). Comfortable keeps the
 * 780 px column at any width; Wide takes up to 1040 px, the iPad's widest chat
 * column; Full width takes the whole pane.
 * The transcript, its cards and Work cards, the docks above the composer and
 * the composer all follow `--chat-column` (app.css), so they stay one column.
 * Every window shares the choice, as it shares the text size (desktop#449).
 */
import { keepPlaces } from './chatScale'

export type ChatWidth = 'auto' | 'comfortable' | 'wide' | 'full'

export const CHAT_WIDTHS: readonly ChatWidth[] = ['auto', 'comfortable', 'wide', 'full']

/** The choice nobody made yet: drawn without a mark on the page and kept as no key. */
export const DEFAULT_CHAT_WIDTH: ChatWidth = 'auto'

const WIDTH_KEY = 'conduit.chatWidth'

function asWidth(value: string | null | undefined): ChatWidth {
  return CHAT_WIDTHS.includes(value as ChatWidth) ? (value as ChatWidth) : DEFAULT_CHAT_WIDTH
}

export function readChatWidth(): ChatWidth {
  try {
    return asWidth(localStorage.getItem(WIDTH_KEY))
  } catch {
    return DEFAULT_CHAT_WIDTH
  }
}

/** Draws the chat at `width` in this window, every transcript on show staying on what it showed. */
export function drawChatWidth(width: ChatWidth): void {
  const root = document.documentElement
  const now = asWidth(root.dataset.chatWidth)
  if (now === width) return
  keepPlaces(() => {
    if (width === DEFAULT_CHAT_WIDTH) delete root.dataset.chatWidth
    else root.dataset.chatWidth = width
  })
}

/** Draws `width` and keeps it for every window and the next launch. */
export function applyChatWidth(width: ChatWidth): void {
  drawChatWidth(width)
  try {
    if (width === DEFAULT_CHAT_WIDTH) localStorage.removeItem(WIDTH_KEY)
    else localStorage.setItem(WIDTH_KEY, width)
  } catch {
    // The default next time.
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
