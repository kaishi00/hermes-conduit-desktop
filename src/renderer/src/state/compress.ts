/**
 * `/compress` (and Compress Now, and a Bot Chat's `/new`), as the phone runs
 * it: never through `slash.exec`. The session authority (Hermes' Webapp)
 * refuses `/compress` there (`unsupported_command`) and takes it as a
 * `compress` mutation; the older gateway has `session.compress`, whose LLM
 * call can outlive the generic request timeout. Only a gateway with neither
 * (`-32601`) goes back to `slash.exec`.
 */
import { authorityMutation } from './chatActions'
import { t } from '../../../shared/i18n'

type Rpc = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
type Http = <T = unknown>(method: 'GET' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<T>

/** Whether the gateway has no such method: only then does `/compress` go through `slash.exec`. */
export function missingMethod(error: unknown): boolean {
  if ((error as { code?: unknown } | null)?.code === -32601) return true
  return /method not found|unknown method|no such method|-32601/i.test(error instanceof Error ? error.message : String(error))
}

/**
 * Runs the compression. `arg` is what followed `/compress`, sent whole: Hermes
 * parses it as every native client does (`here [N]`, `--preview`, a focus).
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
  return rpc('session.compress', params)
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
