/**
 * A file a reply named opens in the side panel or the workbench (App.tsx). That file belongs to the chat
 * that named it: switching chats must not carry it into the next chat's panel, and coming back to the
 * chat that named it shows it again (desktop issue 1261).
 */
export type RevealChat = { id?: string | null; draft?: number | null; profile?: string | null }

/** The chat's own name: its stored id, else the new chat's draft, with the bot it is with. */
export function revealChatKey(chat: RevealChat | null | undefined): string {
  const who = chat?.id ?? (chat?.draft === undefined || chat?.draft === null ? '' : `draft:${chat.draft}`)
  return `${(chat?.profile ?? 'default').toLowerCase()}\n${who}`
}

/**
 * The reveal the open chat may open: one made here, or none. Another chat's file stays out of this
 * chat's panel; this chat's own comes back when its panel returns.
 */
export function revealInChat<T extends { chat: string }>(
  reveal: T | null | undefined,
  chat: RevealChat | null | undefined
): T | null {
  if (!reveal) return null
  return reveal.chat === revealChatKey(chat) ? reveal : null
}

