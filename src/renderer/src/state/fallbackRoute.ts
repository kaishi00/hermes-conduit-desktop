/**
 * Hermes moving a running turn to its fallback model (`status.update` of kind `fallback`): the
 * model chip shows the route now serving the reply, as on the phone (hermes-conduit 4432). The
 * session's info is read once, never Hermes' own copy; a gateway without `session.info` names
 * the model in its `session.usage`.
 */

type Rpc = <T>(method: string, params?: Record<string, unknown>) => Promise<T>

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const named = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined)

/** Whether a `status.update` says Hermes switched the turn to a fallback model. */
export function isFallbackStatus(payload: unknown): boolean {
  return named(record(payload).kind)?.toLowerCase() === 'fallback'
}

/** The model and provider the session runs on now; null when Hermes names neither. */
export async function readFallbackRoute(rpc: Rpc, sessionId: string): Promise<{ model?: string; provider?: string } | null> {
  if (!sessionId) return null
  const info = await rpc<unknown>('session.info', { session_id: sessionId }).then(record, () => null)
  if (info) {
    const row = Object.keys(record(info.info)).length ? record(info.info) : info
    const model = named(row.model) ?? named(record(row.usage).model)
    const provider = named(row.provider)
    if (model || provider) return { ...(model ? { model } : {}), ...(provider ? { provider } : {}) }
  }
  const usage = await rpc<unknown>('session.usage', { session_id: sessionId }).then(record, () => ({}) as Record<string, unknown>)
  const model = named(record(usage.usage).model) ?? named(usage.model)
  return model ? { model } : null
}
