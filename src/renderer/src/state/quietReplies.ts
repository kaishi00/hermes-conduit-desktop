/** Local presentation only: no server state, no transcript and no dismissal of an alert needing a decision. */
export const QUIET_REPLY_KEY = 'conduit.quiet-successful-replies.since'
export const QUIET_REPLY_MS = 60 * 60 * 1000

export function quietReplyUntil(now = Date.now()): number | null {
  try {
    const raw = localStorage.getItem(QUIET_REPLY_KEY)
    if (!raw || !/^\d{1,13}$/.test(raw)) return null
    const since = Number(raw)
    return since <= now && now < since + QUIET_REPLY_MS ? since + QUIET_REPLY_MS : null
  } catch { return null }
}

export function setQuietReplies(quiet: boolean, now = Date.now()): boolean {
  try {
    if (quiet) localStorage.setItem(QUIET_REPLY_KEY, String(now))
    else localStorage.removeItem(QUIET_REPLY_KEY)
    return true
  } catch { return false }
}

export const isSuccessfulReply = (payload: unknown): boolean =>
  !(payload && typeof payload === 'object' && 'status' in payload && payload.status === 'error')

/** Read after awaited host/window lookups, before constructing a notification or playing its sound. */
export function presentChatAlert<T>(routine: boolean, present: () => T): T | null {
  return routine && quietReplyUntil() !== null ? null : present()
}
