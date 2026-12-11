/**
 * `/undo [N]` (Edit and resend, and a typed `/undo`), as Hermes' own clients run
 * it: never through `slash.exec`, which the session authority refuses for an
 * app's chat (`unsupported_command`, issue 1619), but through its `session.undo`
 * — the last user turn and everything after it, one turn per call, so N turns
 * take N calls. Only a gateway without the method (`-32601`) goes back to
 * `slash.exec`, whose own `/undo N` works there.
 */
import type { TranscriptItem } from './transcript'

type Rpc = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>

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
