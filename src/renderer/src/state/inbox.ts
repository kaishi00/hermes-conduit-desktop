/**
 * Hermes scheduled-job Inbox (`cron/inbox.py`, `gateway/session_inbox.py`):
 * profile-scoped finished (and running) cron runs delivered with `--deliver inbox`,
 * with backend-authoritative read state (`last_read_at` watermark) shared across
 * Hermes Desktop, Web, and Conduit.
 */

export interface InboxItem {
  sessionId: string
  jobId: string
  jobName: string
  /** Unix seconds. */
  deliveredAt: number
  preview: string
  unread: boolean
  running: boolean
}

export interface InboxListResponse {
  items: InboxItem[]
  unreadCount: number
}

export interface InboxState {
  scope: string
  /** True once this host answered `inbox.list`; false on `-32601` (older server). */
  available: boolean
  /** True once this host explicitly answered `-32601` for `inbox.list`. */
  unsupported: boolean
  /** True once the current scope's first list landed. */
  loaded: boolean
  /** Non-null when the current scope's first list failed. */
  loadError: string | null
  items: InboxItem[]
  unreadCount: number
  /** sessionId -> desired unread value for in-flight `inbox.read` writes. */
  pendingWrites: Record<string, boolean>
}

export const INBOX_LIST_LIMIT = 200

export function initialInboxState(): InboxState {
  return {
    scope: '',
    available: false,
    unsupported: false,
    loaded: false,
    loadError: null,
    items: [],
    unreadCount: 0,
    pendingWrites: {}
  }
}

export function inboxScopeKey(host: string | null | undefined, profile: string | null | undefined): string {
  const normalizedProfile = (profile ?? '').trim() || 'default'
  return `${host ?? ''}\u0000${normalizedProfile}`
}

export function isMissingInboxRpc(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (code === -32601) return true
  }
  const message = error instanceof Error ? error.message : String(error ?? '')
  const lowered = message.toLowerCase()
  return (
    lowered.includes('-32601') ||
    lowered.includes('method not found') ||
    lowered.includes('unknown method') ||
    lowered.includes('no such method')
  )
}

export function decodeInboxItem(raw: unknown): InboxItem | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const sessionId = typeof row.session_id === 'string' ? row.session_id.trim() : ''
  if (!sessionId) return null
  const jobId = typeof row.job_id === 'string' ? row.job_id : ''
  const jobName = typeof row.job_name === 'string' && row.job_name.trim() ? row.job_name.trim() : jobId || sessionId
  const deliveredAt = typeof row.delivered_at === 'number' && Number.isFinite(row.delivered_at) ? row.delivered_at : 0
  const preview = typeof row.preview === 'string' ? row.preview.trim() : ''
  const unread = Boolean(row.unread)
  const running = Boolean(row.running)
  return { sessionId, jobId, jobName, deliveredAt, preview, unread, running }
}

export function decodeInboxList(raw: unknown): InboxListResponse {
  if (!raw || typeof raw !== 'object') return { items: [], unreadCount: 0 }
  const obj = raw as Record<string, unknown>
  const rawItems = Array.isArray(obj.items) ? obj.items : []
  const items = rawItems.map(decodeInboxItem).filter((item): item is InboxItem => item !== null)
  const unreadCount =
    typeof obj.unread_count === 'number' && Number.isFinite(obj.unread_count)
      ? Math.max(0, Math.floor(obj.unread_count))
      : items.filter(item => item.unread).length
  return { items, unreadCount }
}

export function enterInboxScope(state: InboxState, nextScope: string, resetAvailability = false): InboxState {
  if (state.scope === nextScope && !resetAvailability) return state
  return {
    scope: nextScope,
    available: resetAvailability ? false : state.available,
    unsupported: resetAvailability ? false : state.unsupported,
    loaded: false,
    loadError: null,
    items: [],
    unreadCount: 0,
    pendingWrites: {}
  }
}

export function applyInboxList(state: InboxState, response: InboxListResponse, targetScope: string): InboxState {
  if (state.scope !== targetScope) return state
  let adjustedUnread = response.unreadCount
  const nextPending: Record<string, boolean> = {}
  const merged = response.items.map(item => {
    const desired = state.pendingWrites[item.sessionId]
    if (desired === undefined) return item
    if (item.unread === desired) {
      return item
    }
    nextPending[item.sessionId] = desired
    adjustedUnread += desired ? 1 : -1
    return { ...item, unread: desired }
  })
  return {
    ...state,
    available: true,
    unsupported: false,
    loaded: true,
    loadError: null,
    items: merged,
    unreadCount: Math.max(0, adjustedUnread),
    pendingWrites: nextPending
  }
}

export function applyInboxUnsupported(state: InboxState, targetScope: string): InboxState {
  if (state.scope !== targetScope) return state
  return {
    ...state,
    available: false,
    unsupported: true,
    loaded: false,
    loadError: null,
    items: [],
    unreadCount: 0,
    pendingWrites: {}
  }
}

export function applyInboxError(state: InboxState, message: string, targetScope: string): InboxState {
  if (state.scope !== targetScope) return state
  if (state.loaded) return state
  return { ...state, loadError: message }
}

export function beginOptimisticInboxRead(
  state: InboxState,
  sessionId: string,
  read: boolean,
  targetScope: string
): { state: InboxState; changed: boolean } {
  if (state.scope !== targetScope) return { state, changed: false }
  const desiredUnread = !read
  const index = state.items.findIndex(item => item.sessionId === sessionId)
  if (index < 0 || state.items[index]!.unread === desiredUnread) {
    return { state, changed: false }
  }
  const items = state.items.map((item, i) => (i === index ? { ...item, unread: desiredUnread } : item))
  return {
    changed: true,
    state: {
      ...state,
      items,
      unreadCount: Math.max(0, state.unreadCount + (desiredUnread ? 1 : -1)),
      pendingWrites: { ...state.pendingWrites, [sessionId]: desiredUnread }
    }
  }
}

export function confirmOptimisticInboxRead(state: InboxState, sessionId: string, unread: boolean, targetScope: string): InboxState {
  if (state.scope !== targetScope) return state
  const nextPending = { ...state.pendingWrites }
  delete nextPending[sessionId]
  const index = state.items.findIndex(item => item.sessionId === sessionId)
  if (index < 0 || state.items[index]!.unread === unread) {
    return { ...state, pendingWrites: nextPending }
  }
  const items = state.items.map((item, i) => (i === index ? { ...item, unread } : item))
  return {
    ...state,
    items,
    unreadCount: Math.max(0, state.unreadCount + (unread ? 1 : -1)),
    pendingWrites: nextPending
  }
}

export function rollbackOptimisticInboxRead(state: InboxState, sessionId: string, read: boolean, targetScope: string): InboxState {
  if (state.scope !== targetScope) return state
  const desiredUnread = !read
  if (state.pendingWrites[sessionId] !== desiredUnread) return state
  const nextPending = { ...state.pendingWrites }
  delete nextPending[sessionId]
  const index = state.items.findIndex(item => item.sessionId === sessionId)
  if (index < 0 || state.items[index]!.unread !== desiredUnread) {
    return { ...state, pendingWrites: nextPending }
  }
  const items = state.items.map((item, i) => (i === index ? { ...item, unread: read } : item))
  return {
    ...state,
    items,
    unreadCount: Math.max(0, state.unreadCount + (read ? 1 : -1)),
    pendingWrites: nextPending
  }
}

export function isRunningInboxSession(state: InboxState, sessionId: string | null | undefined): boolean {
  if (!sessionId) return false
  return state.items.some(item => item.sessionId === sessionId && item.running)
}
