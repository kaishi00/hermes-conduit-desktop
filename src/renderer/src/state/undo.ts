/**
 * `/undo [N]` (Edit and resend, and a typed `/undo`), as Hermes' own clients run
 * it: never through `slash.exec`, which the session authority refuses for an
 * app's chat (`unsupported_command`, issue 1619). The session authority takes
 * the turns back with its `session.mutate` rewind (issue 1947: it refuses the
 * older gateway's `session.undo` with `-32601`, and the `/undo` fallback with
 * that same `unsupported_command`). An older gateway without the mutation
 * keeps `session.undo` — the last user turn and everything after it, one turn
 * per call, so N turns take N calls — and only one without that method too
 * (`-32601`) goes back to `slash.exec`.
 */
import type { TranscriptItem } from './transcript'
import { authorityMutation } from './chatActions'

type Rpc = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
type Http = <T = unknown>(method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<T>

/**
 * How many turns a `/undo [N]` takes back (Hermes' own reading: N, at least one),
 * or null when the words after it aren't a count at all and Hermes should say so.
 */
export function undoCount(arg: string): number | null {
  const words = arg.trim()
  if (!words) return 1
  if (!/^\d+$/.test(words)) return null
  return Math.max(1, Number(words))
}

/**
 * The message `/undo N` gives back to the composer: the Nth message of yours from
 * the end, counting as the chat draws them (a steer is part of its turn, a message
 * still on its way is not sent yet). Null when the chat holds fewer: the command
 * then stays Hermes' own.
 */
export function undoTarget(items: readonly TranscriptItem[], turns: number): { text: string } | null {
  let seen = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.kind !== 'user' || item.pending) continue
    if (++seen !== turns) continue
    return { text: item.text }
  }
  return null
}

export interface UndoAnswer {
  /** What the composer takes back: what the chat holds for the message, or what was passed in. */
  message: string
  /** The stored rows the undo took back; 0 when Hermes had nothing left to take. */
  removed: number
}

/**
 * Takes `turns` user turns back on the session authority. `message` is the chat's
 * own copy of the message being edited, the answer's fallback when Hermes took
 * nothing but a turn went back. `intent` is `retry` where Hermes' own client
 * counts the undo as a retry (Ink's /retry); a plain Edit and resend is `undo`.
 */
export async function undoChat(
  rpc: Rpc,
  sessionId: string,
  profile: string | undefined,
  turns: number,
  message: string,
  intent: 'retry' | 'undo' = 'undo'
): Promise<UndoAnswer> {
  let removed = 0
  for (let done = 0; done < turns; done++) {
    const params: Record<string, unknown> = { session_id: sessionId, intent }
    if (profile) params.profile = profile
    const answer = (await rpc<{ removed?: unknown }>('session.undo', params)) ?? {}
    const count = typeof answer.removed === 'number' && Number.isFinite(answer.removed) ? answer.removed : 0
    // A turn that held no row (an empty transcript) leaves nothing for the next call either.
    if (!count) return { message: removed ? message : '', removed }
    removed += count
  }
  return { message, removed }
}

/** One user turn of a rewind snapshot: its durable row id and its words, when they were text. */
export interface RewindTurn {
  rowId: number
  text: string | null
}

/** A rewind snapshot's text content: the row's string, or the text parts of a structured content list. */
function snapshotText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const parts = content.flatMap(part => {
    if (!part || typeof part !== 'object') return []
    const text = (part as { text?: unknown }).text
    return typeof text === 'string' ? [text] : []
  })
  return parts.length ? parts.join('') : null
}

/**
 * The user turns a `session.resume` snapshot holds, oldest first, as the phone's
 * SessionRewindSnapshot.userTurn reads them: a live user row with a durable id, a
 * person's own turn (a steer too), never an archived or compaction row.
 */
export function rewindTurns(messages: readonly unknown[] | null | undefined): RewindTurn[] {
  const turns: RewindTurn[] = []
  for (const raw of messages ?? []) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    if (row.role !== 'user') continue
    const rowId = typeof row.row_id === 'number' && Number.isInteger(row.row_id) && row.row_id > 0 ? row.row_id : null
    if (!rowId || row.archived === true || row._compressed_summary === true) continue
    const kind = row.display_kind
    if (kind !== undefined && kind !== null && kind !== '' && kind !== 'steer') continue
    turns.push({ rowId, text: snapshotText(row.content) })
  }
  return turns
}

/** The `/undo N` target in a rewind snapshot: its Nth user turn from the end, or null when it holds fewer. */
export function rewindTarget(turns: readonly RewindTurn[], count: number): RewindTurn | null {
  return count >= 1 && turns.length >= count ? (turns[turns.length - count] ?? null) : null
}

/**
 * Takes `turns` user turns back on the session authority: its `session.mutate` rewind
 * (`operation: rewind`, `payload.target_message_id`) on the Nth user row from the end of
 * a fresh `session.resume` snapshot, as the phone's rewindSession does. `message` is the
 * chat's own copy of the words being edited, the fallback when the snapshot has none.
 */
export async function rewindChat(
  rpc: Rpc,
  http: Http,
  sessionId: string,
  profile: string | undefined,
  turns: number,
  message: string
): Promise<UndoAnswer> {
  const params: Record<string, unknown> = { session_id: sessionId, cols: 96, source: 'desktop' }
  if (profile) params.profile = profile
  const snapshot = await rpc<{ messages?: unknown[] }>('session.resume', params)
  const target = rewindTarget(rewindTurns(snapshot?.messages), turns)
  if (!target) return { message: '', removed: 0 }
  const answer = (await authorityMutation<{ rewound_count?: unknown; status?: unknown; target_message?: unknown }>(
    rpc,
    http,
    sessionId,
    profile,
    'rewind',
    { target_message_id: target.rowId }
  )) ?? {}
  const nothing = answer.status === 'nothing'
  const count =
    typeof answer.rewound_count === 'number' && Number.isFinite(answer.rewound_count)
      ? answer.rewound_count
      : nothing
        ? 0
        : 1
  if (count <= 0) return { message: '', removed: 0 }
  const carried = answer.target_message && typeof answer.target_message === 'object'
    ? snapshotText((answer.target_message as { content?: unknown }).content)
    : null
  return { message: message || carried || target.text || '', removed: count }
}
