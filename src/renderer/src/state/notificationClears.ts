/**
 * Cross-device notification clears (hermes-conduit #4140): the desktop reports
 * a chat read to its host plugin, and polls the plugin's profile-scoped clear
 * log so a clear made on another device closes local notifications here.
 * The first request for a profile only records the sequence number, so old
 * clears are never replayed; the route is optional, so a 404 backs off.
 */
import { useEffect, useRef } from 'react'
import { gateway } from '../gateway'
import {
  closeTrackedNotifications,
  completionClearedBy,
  waitingClearedBy,
  type NotificationClearItem
} from './notificationTracking'

export const NOTIFICATION_CLEAR_PATH = '/api/plugins/conduit_push/notifications/clear'
export const NOTIFICATION_CLEARS_PATH = '/api/plugins/conduit_push/notifications/clears'
export const NOTIFICATION_CLEAR_CAPABILITY = 'notifications-clear'
export const CLEARS_POLL_MS = 4_000
/** Backoff after the clears route answers 404 (plugin too old or missing). */
export const CLEARS_MISSING_BASE_MS = 30_000
export const CLEARS_MISSING_MAX_MS = 10 * 60_000

export function clearsMissingBackoff(misses: number): number {
  return Math.min(CLEARS_MISSING_BASE_MS * 2 ** Math.min(Math.max(misses, 1) - 1, 8), CLEARS_MISSING_MAX_MS)
}

const profileQuery = (profile?: string) => !!profile && profile !== 'default'

export function notificationClearPath(profile?: string): string {
  return profileQuery(profile) ? `${NOTIFICATION_CLEAR_PATH}?profile=${encodeURIComponent(profile!)}` : NOTIFICATION_CLEAR_PATH
}

export function notificationClearsPath(profile?: string, after?: number): string {
  const params = new URLSearchParams()
  if (profileQuery(profile)) params.set('profile', profile!)
  if (after !== undefined) params.set('after', String(after))
  const query = params.toString()
  return query ? `${NOTIFICATION_CLEARS_PATH}?${query}` : NOTIFICATION_CLEARS_PATH
}

const isNotFound = (error: unknown): boolean => {
  const e = error as { code?: unknown; message?: unknown } | null
  return e?.code === 404 || /\b404\b/i.test(typeof e?.message === 'string' ? e.message : '') || /not found/i.test(typeof e?.message === 'string' ? e.message : '')
}

const str = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** Parse `GET /notifications/clears` ({ seq, clears }). */
export function clearsFrom(body: unknown): { seq: number | null; clears: NotificationClearItem[] } {
  const root = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const seq = typeof root.seq === 'number' && Number.isFinite(root.seq) ? root.seq : null
  const clears: NotificationClearItem[] = []
  for (const raw of Array.isArray(root.clears) ? root.clears : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const kind = str(item.kind) ?? ''
    if (kind !== 'completion' && kind !== 'waiting') continue
    const sessionIds = Array.isArray(item.session_ids)
      ? item.session_ids.filter((id): id is string => typeof id === 'string' && !!id)
      : []
    const chat = str(item.chat) || undefined
    const requestId = str(item.request_id) || undefined
    const room = str(item.room) || undefined
    const slot = str(item.slot) || undefined
    const thread = str(item.thread) || undefined
    if (!sessionIds.length && !chat && !requestId && !room && !slot) continue
    clears.push({
      ...(typeof item.seq === 'number' ? { seq: item.seq } : {}),
      ...(typeof item.at === 'number' ? { at: item.at } : {}),
      kind,
      sessionIds,
      ...(chat ? { chat } : {}),
      ...(slot ? { slot } : {}),
      ...(requestId ? { requestId } : {}),
      ...(room ? { room } : {}),
      ...(thread ? { thread } : {})
    })
  }
  return { seq, clears }
}

/** Apply one remote clear locally: completion closes matching completions, waiting closes its request or reconciles. */
export function applyNotificationClear(clear: NotificationClearItem, onWaitingClear?: () => void): number {
  if (clear.kind === 'completion') {
    return closeTrackedNotifications(entry => completionClearedBy(entry, clear))
  }
  if (clear.kind === 'waiting') {
    if (clear.requestId) {
      const closed = closeTrackedNotifications(entry => entry.kind === 'waiting' && entry.requestId === clear.requestId)
      if (!closed) onWaitingClear?.()
      return closed
    }
    const closed = closeTrackedNotifications(entry => waitingClearedBy(entry, clear))
    onWaitingClear?.()
    return closed
  }
  return 0
}

/** A chat read report sent to the plugin; 404 backs off, other failures are ignored. */
let readMisses = 0
let readBlockedUntil = 0

export function resetNotificationClearState(): void {
  readMisses = 0
  readBlockedUntil = 0
}

export async function reportNotificationRead(
  profile: string | undefined,
  sessionIds: readonly string[],
  post: (path: string, body: unknown) => Promise<unknown> = (path, body) => gateway.http('POST', path, body, 10_000)
): Promise<boolean> {
  const ids = [...new Set(sessionIds.filter(Boolean))].slice(0, 16)
  if (!ids.length || Date.now() < readBlockedUntil) return false
  try {
    await post(notificationClearPath(profile), { session_ids: ids, kind: 'completion' })
    readMisses = 0
    readBlockedUntil = 0
    return true
  } catch (error) {
    if (isNotFound(error)) {
      readMisses += 1
      readBlockedUntil = Date.now() + clearsMissingBackoff(readMisses)
    }
    return false
  }
}

export interface NotificationClearOptions {
  /** Every dashboard profile to poll (the default profile is '' or 'default'). */
  profiles?: readonly string[]
  /** Called for a waiting clear without a tracked request, so waiting notifications can be reconciled. */
  onWaitingClear?: () => void
}

/**
 * Poll every profile's `notifications/clears` log on the active host while
 * connected, closing local notifications the clear names. Runs immediately on
 * focus and every 4 s; a profile's first answer records its seq and ignores
 * its clears.
 */
export function useNotificationClears(connected: boolean, host: string, options: NotificationClearOptions = {}): void {
  const profiles = options.profiles?.length ? options.profiles : ['']
  const profileKey = [...new Set(profiles.map(name => (!name || name.toLowerCase() === 'default' ? '' : name)))].sort().join('\n')
  const onWaitingClear = useRef(options.onWaitingClear)
  onWaitingClear.current = options.onWaitingClear
  const seqs = useRef(new Map<string, number>())
  const missed = useRef(new Map<string, number>())
  const dueAt = useRef(new Map<string, number>())
  const generation = useRef(0)

  useEffect(() => {
    if (!connected) return
    const gen = ++generation.current
    let stopped = false
    const current = () => !stopped && gen === generation.current
    const names = profileKey ? profileKey.split('\n') : ['']
    const read = async () => {
      const now = Date.now()
      await Promise.all(
        names.map(async name => {
          const key = `${host}\u0000${name}`
          if ((dueAt.current.get(key) ?? 0) > now) return
          const known = seqs.current.get(key)
          const first = known === undefined
          let body: unknown
          try {
            body = await gateway.http('GET', notificationClearsPath(name || undefined, first ? undefined : known))
          } catch (error) {
            if (!current()) return
            if (isNotFound(error)) {
              const misses = (missed.current.get(key) ?? 0) + 1
              missed.current.set(key, misses)
              dueAt.current.set(key, Date.now() + clearsMissingBackoff(misses))
            }
            return
          }
          if (!current()) return
          missed.current.delete(key)
          dueAt.current.delete(key)
          const parsed = clearsFrom(body)
          if (parsed.seq !== null) seqs.current.set(key, parsed.seq)
          if (first) return
          for (const clear of parsed.clears) {
            if (clear.seq !== undefined && known !== undefined && clear.seq <= known) continue
            applyNotificationClear(clear, onWaitingClear.current)
          }
        })
      )
    }
    void read()
    const timer = setInterval(() => void read(), CLEARS_POLL_MS)
    const onFocus = () => void read()
    const onVisibility = () => {
      if (!document.hidden) void read()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [connected, host, profileKey])
}
