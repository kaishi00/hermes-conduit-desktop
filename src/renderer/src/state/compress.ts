/**
 * `/compress` (and Compress Now, and a Bot Chat's `/new`), as the phone runs
 * it: never through `slash.exec`. The session authority (Hermes' Webapp)
 * refuses `/compress` there (`unsupported_command`) and takes it as a
 * `compress` mutation; the older gateway has `session.compress`, whose LLM
 * call can outlive the generic request timeout. Only a gateway with neither
 * (`-32601`) goes back to `slash.exec`.
 */
import { useSyncExternalStore } from 'react'
import { authorityMutation } from './chatActions'
import { t } from '../../../shared/i18n'
import { isMissingMethod } from './missingMethod'
import { COMPRESS_TIMEOUT_MS } from '../../../shared/compressTimeout'

/**
 * The chats compressing now, by transcriptCache key, as the phone keeps them
 * (`compressingSessionIDs`, `serverCompactingSessionIDs`): a run this window
 * started, until its call returns, and one Hermes says goes on (a `pending`
 * answer, a `compacting` status), until its `compacted` edge, the agent's next
 * output, or one compression budget passes. The composer says "Compressing…"
 * meanwhile, and another /compress there is answered rather than sent.
 */
const running = new Map<string, number>()
/** Hermes' own compressions, by chat key: the budget's timer and the live session it runs on. */
const hermes = new Map<string, { timer: ReturnType<typeof setTimeout>; session?: string }>()
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())
/** As long as the compression call may take (connection.rpcTimeoutMs, the same constant). */
export const COMPRESS_BUDGET_MS = COMPRESS_TIMEOUT_MS

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isCompressing(key: string | null | undefined): boolean {
  return !!key && (running.has(key) || hermes.has(key))
}

/** Whether the chat under this key compresses now. */
export function useCompressing(key: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => isCompressing(key))
}

/** A compression this window runs for the chat: the returned call ends it. */
export function beginCompressing(key: string | null | undefined): () => void {
  if (!key) return () => {}
  running.set(key, (running.get(key) ?? 0) + 1)
  tell()
  let ended = false
  return () => {
    if (ended) return
    ended = true
    const left = (running.get(key) ?? 1) - 1
    if (left > 0) running.set(key, left)
    else running.delete(key)
    tell()
  }
}

/**
 * Hermes compresses the chat (a `pending` answer, a `compacting` status) until it says it's done, or one budget
 * passes. `session` is the live session it runs on, so its end is heard while another chat is on screen.
 */
export function hermesCompressing(key: string | null | undefined, session?: string, ms = COMPRESS_BUDGET_MS) {
  if (!key) return
  const was = hermes.get(key)
  if (was) clearTimeout(was.timer)
  hermes.set(key, {
    session,
    timer: setTimeout(() => {
      hermes.delete(key)
      tell()
    }, ms)
  })
  if (!was) tell()
}

/** Hermes' compression of the chat is over: its `compacted` edge, or the agent writing again. */
export function hermesCompressed(key: string | null | undefined) {
  const was = key ? hermes.get(key) : undefined
  if (!key || !was) return
  clearTimeout(was.timer)
  hermes.delete(key)
  tell()
}

/** The same, for the chat whose live session this is: its edge came while another chat was on screen. */
export function hermesCompressedSession(session: string | null | undefined) {
  if (!session) return
  for (const [key, claim] of hermes) if (claim.session === session) hermesCompressed(key)
}

/**
 * What a `status.update` says of compression, as the phone reads its kind: `compacting` runs (but
 * not a one-shot warning or notice Hermes tags the same way, which no `compacted` follows),
 * `compacted` ended, anything else neither.
 */
export function compactionEdge(payload: unknown): 'compacting' | 'compacted' | null {
  const row = record(payload)
  const kind = text(row.kind)?.toLowerCase()
  if (kind === 'compacted') return 'compacted'
  if (kind !== 'compacting') return null
  const words = text(row.text) ?? ''
  return words.includes('\u26A0') || words.startsWith('\u2139') ? null : 'compacting'
}

/**
 * Hermes' refusal of a compression because one already runs for the chat (another
 * window, the phone, an automatic one): said as the phone's lock answer is, not as a failure.
 */
export function compressionAlreadyRunning(e: unknown): boolean {
  const words = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  return /\/compress is running|compression is already in progress|compression lock/i.test(words)
}

type Rpc = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
type Http = <T = unknown>(method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<T>

/**
 * Runs the compression. `arg` is what followed `/compress`, sent whole: Hermes
 * parses it as every native client does (`here [N]`, `--preview`, a focus).
 * A chat opened before the Webapp's `gateway.ready` named it the authority
 * asks `session.compress`, which the Webapp doesn't have: that goes again as
 * the mutation, as a model pick does, so the refusal never reaches `slash.exec`.
 */
export async function compressChat(
  rpc: Rpc,
  http: Http,
  sessionId: string,
  profile: string | undefined,
  authority: boolean,
  arg: string
): Promise<unknown> {
  const focus = arg.trim()
  if (authority) return authorityMutation(rpc, http, sessionId, profile, 'compress', focus ? { focus } : {})
  const params: Record<string, unknown> = { session_id: sessionId }
  if (focus) params.focus_topic = focus
  if (profile) params.profile = profile
  try {
    return await rpc('session.compress', params)
  } catch (e) {
    if (!isMissingMethod(e)) throw e
    return authorityMutation(rpc, http, sessionId, profile, 'compress', focus ? { focus } : {})
  }
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/**
 * The note a compression leaves in the chat, as the phone words it
 * (compressionRecord): Hermes' summary lines (a refusal or an abort says so in
 * them), a preview's lines, the host's own words, else the removed count.
 */
export function compressionNote(result: unknown): string {
  const row = record(result)
  const summary = record(row.summary)
  const status = text(row.status)?.toLowerCase()
  if (row.lock_held === true) return text(row.message) ?? t('Compression is already in progress.')
  if (status === 'pending') return text(row.message) ?? t('Compression continues in the background; the transcript will refresh when it finishes.')
  if (status === 'aborted' || summary.aborted === true) {
    const detail = text(summary.headline) ?? text(summary.note) ?? text(row.message)
    return detail ? `⚠️ ${detail}` : t('⚠️ Context compression was aborted; the transcript is unchanged.')
  }
  if (status === 'preview' && Array.isArray(row.lines)) {
    const lines = row.lines.map(text).filter((line): line is string => !!line)
    if (lines.length) return lines.join('\n')
  }
  const lines = [summary.headline, summary.token_line, summary.note].map(text).filter((line): line is string => !!line)
  if (lines.length) return lines.join('\n\n')
  const host = text(record(row.host_ack).output)
  if (host) return host
  const removed = typeof row.removed === 'number' ? row.removed : 0
  return removed > 0 ? t('Compressed {count} messages.', { count: removed }) : t('Nothing to compress.')
}
