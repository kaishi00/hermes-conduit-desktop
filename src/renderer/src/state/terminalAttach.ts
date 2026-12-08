/** terminal-attach-v1: no replay cursor or durable state, unlike owned shells. */
export const ATTACH_CAPABILITY = 'terminal-attach-v1'
export const ATTACH_SESSIONS = '/api/plugins/conduit_push/terminals/attach/sessions'
export const ATTACH_SOCKET = '/api/plugins/conduit_push/terminals/attach/socket'
export const MAX_INPUT_BYTES = 16 * 1024
const MAX_FRAME_CHARS = 128 * 1024

export interface AttachSession { id: string; name: string; windows: number; attached: number }
export interface AttachList { available: boolean; reason: string | null; sessions: AttachSession[] }
const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
export function parseSession(raw: unknown): AttachSession | null {
  const row = record(raw)
  if (typeof row.id !== 'string' || !row.id || row.id.length > 1024 || typeof row.name !== 'string' || row.name.length > 1024) return null
  return { id: row.id, name: row.name, windows: typeof row.windows === 'number' ? row.windows : 0, attached: typeof row.attached === 'number' ? row.attached : 0 }
}
export function parseAttachList(raw: unknown): AttachList {
  const json = record(raw)
  if (json.ok !== true || typeof json.available !== 'boolean' || !Array.isArray(json.sessions)) throw new Error('Invalid session list')
  return { available: json.available, reason: typeof json.reason === 'string' ? json.reason : null, sessions: json.available ? json.sessions.slice(0, 256).map(parseSession).filter((s): s is AttachSession => s !== null) : [] }
}
/** This new route always uses profile (not the legacy dashboard profile query). */
export const attachQuery = (profile?: string): Record<string, string> => profile ? { profile } : {}
export const attachListPath = (profile?: string) => `${ATTACH_SESSIONS}${profile ? `?profile=${encodeURIComponent(profile)}` : ''}`
export const attachSocketQuery = (session: AttachSession, profile?: string) => ({ id: session.id, cols: '80', rows: '24', ...attachQuery(profile) })
export const takeControlFrame = (takeover = false) => JSON.stringify({ type: 'control', action: 'take', takeover })
export const releaseControlFrame = () => JSON.stringify({ type: 'control', action: 'release' })
export const detachFrame = () => JSON.stringify({ type: 'detach' })
export function attachInputFrame(data: string): string | null {
  return new TextEncoder().encode(data).length <= MAX_INPUT_BYTES ? JSON.stringify({ type: 'input', data }) : null
}
export type AttachFrame =
  | { type: 'hello'; session: AttachSession; mode: 'view' }
  | { type: 'output'; bytes: Uint8Array }
  | { type: 'control'; mode: 'view' | 'control' }
  | { type: 'error'; code: string; message: string }
  | { type: 'exit' }
export function parseAttachFrame(data: string): AttachFrame | null {
  if (data.length > MAX_FRAME_CHARS) return null
  try {
    const json = record(JSON.parse(data))
    if (json.type === 'hello' && json.mode === 'view') {
      const session = parseSession(json.session)
      return session ? { type: 'hello', session, mode: 'view' } : null
    }
    if (json.type === 'control' && (json.mode === 'view' || json.mode === 'control')) return { type: 'control', mode: json.mode }
    if (json.type === 'output' && typeof json.b64 === 'string') {
      const binary = atob(json.b64)
      return { type: 'output', bytes: Uint8Array.from(binary, c => c.charCodeAt(0)) }
    }
    if (json.type === 'error' && typeof json.code === 'string' && typeof json.message === 'string') return { type: 'error', code: json.code, message: json.message }
    if (json.type === 'exit') return { type: 'exit' }
  } catch { /* Malformed transport data never becomes terminal input. */ }
  return null
}
