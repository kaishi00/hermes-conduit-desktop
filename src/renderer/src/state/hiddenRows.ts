/**
 * Hidden rows don't make a chat unread, after the phone's (hermes-conduit#3594).
 * A chat is unread when its activity moved past the last time it was open here,
 * and Hermes moves a chat's activity for rows no chat draws too: a workstream's
 * wake, the silence marker answering it, a background turn's tool rows, a
 * compaction's summary. So a bot's background work lit its dot with nothing new
 * to read. The plugin says when each chat last got a row it shows
 * (`/sessions/last-visible`, plugin 0.214.0+); a chat whose newest shown row is
 * no newer than when it was seen here counts as read up to its activity.
 */
import { useEffect, useRef } from 'react'
import { isUnread, markKey, type ChatMarks } from './chatMarks'
import type { ChatRow } from './chats'

export const LAST_VISIBLE_PATH = '/api/plugins/conduit_push/sessions/last-visible'
/** The most chats one ask carries (the plugin's cap). */
const MAX_IDS = 200

export const lastVisiblePath = (profile?: string | null) =>
  profile && profile !== 'default' ? `${LAST_VISIBLE_PATH}?profile=${encodeURIComponent(profile)}` : LAST_VISIBLE_PATH

/**
 * Rows unread only because their activity moved: not marked unread here, and
 * not marked on another device (Hermes' watermark 0).
 */
export const hiddenRowCandidates = (marks: ChatMarks, rows: ChatRow[]): ChatRow[] =>
  rows.filter(row => row.readAt !== 0 && !marks.unread.includes(markKey(row)) && isUnread(marks, row))

/** The route's answer, per chat id: seconds since the epoch, or null when the chat shows no row; null when it isn't one. */
export function parseLastVisible(body: unknown): Record<string, number | null> | null {
  const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  if (o.ok !== true || !o.sessions || typeof o.sessions !== 'object') return null
  const found: Record<string, number | null> = {}
  for (const [id, at] of Object.entries(o.sessions as Record<string, unknown>)) {
    if (at === null) found[id] = null
    else if (typeof at === 'number' && Number.isFinite(at)) found[id] = at
  }
  return found
}

/**
 * `marks` with each row read up to its activity whose newest shown row (`visible`,
 * by chat id, in seconds) landed no later than when it was last seen here; the same
 * marks when none does.
 */
export function readHiddenOnly(marks: ChatMarks, rows: ChatRow[], visible: Record<string, number | null>): ChatMarks {
  let seen: Record<string, number> | null = null
  for (const row of rows) {
    if (!(row.id in visible) || row.readAt === 0) continue
    const key = markKey(row)
    if (marks.unread.includes(key)) continue
    const at = visible[row.id]
    // A read on another device (Hermes' watermark, issue 3492) counts as a look too.
    const seenAt = Math.max(marks.seen[key] ?? marks.baseline, row.readAt ?? 0)
    if (at !== null && at * 1000 > seenAt) continue
    if ((row.activeAt ?? 0) <= seenAt) continue
    seen = seen ?? { ...marks.seen }
    seen[key] = row.activeAt ?? 0
  }
  return seen ? { ...marks, seen } : marks
}

type Http = (method: 'POST', path: string, body?: unknown) => Promise<unknown>

/**
 * Asks the plugin about each row unread by activity alone, once per activity, and
 * reads the ones that only got hidden rows. A host without the route is asked
 * again only after it reconnects.
 */
export function useHiddenRowReads(
  http: Http,
  connected: boolean,
  rows: ChatRow[] | null | undefined,
  marks: ChatMarks,
  updateMarks: (change: (current: ChatMarks) => ChatMarks) => void,
  host: string
) {
  const asked = useRef(new Map<string, number>())
  const unserved = useRef(false)
  // The host now, so an answer that lands after a switch to another dashboard is dropped.
  const hostNow = useRef(host)
  hostNow.current = host
  useEffect(() => {
    asked.current.clear()
    unserved.current = false
  }, [host, connected])

  useEffect(() => {
    if (!connected || unserved.current || !rows?.length) return
    const due = hiddenRowCandidates(marks, rows).filter(row => asked.current.get(markKey(row)) !== (row.activeAt ?? 0))
    if (!due.length) return
    const byProfile = new Map<string, ChatRow[]>()
    for (const row of due) {
      const profile = row.profile ?? 'default'
      byProfile.set(profile, [...(byProfile.get(profile) ?? []), row])
    }
    const askedHost = host
    for (const [profile, chats] of byProfile) {
      // One read takes at most MAX_IDS chats, so a long list goes out in several.
      for (let start = 0; start < chats.length; start += MAX_IDS) {
        const batch = chats.slice(start, start + MAX_IDS)
        for (const row of batch) asked.current.set(markKey(row), row.activeAt ?? 0)
        http('POST', lastVisiblePath(profile), { ids: batch.map(row => row.id) })
          .then(body => {
            if (askedHost !== hostNow.current) return
            const visible = parseLastVisible(body)
            if (visible) updateMarks(current => readHiddenOnly(current, batch, visible))
          })
          .catch((error: unknown) => {
            // An answer from a dashboard left behind says nothing about this one.
            if (askedHost !== hostNow.current) return
            // An older plugin without the route: asked again only after a reconnect.
            // Any other failure (a timeout, the host away) tries again on the next change.
            if ((error as { code?: unknown })?.code === 404) unserved.current = true
            else for (const row of batch) asked.current.delete(markKey(row))
            // Either way the dots stay by activity.
          })
      }
    }
  }, [http, connected, rows, marks, updateMarks, host])
}
