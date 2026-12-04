import type { ChatRow } from './chats'

/**
 * Copy Session Reference (desktop issue 1175): the `@session:<profile>/<id>`
 * reference Hermes Desktop's composer and Hermes' session_search read. A chat
 * with no profile is the default profile's, as Hermes Desktop writes it. The
 * reference holds no host: Hermes' own reference can't, so another computer's
 * Hermes resolves it against its own sessions.
 */
export function sessionReference(row: Pick<ChatRow, 'id' | 'profile'>): string {
  return `@session:${row.profile || 'default'}/${row.id}`
}
