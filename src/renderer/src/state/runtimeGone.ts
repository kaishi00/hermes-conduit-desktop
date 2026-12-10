import { t } from '../../../shared/i18n'

/**
 * Whether Hermes refused a chat request because the chat's live runtime is gone: a socket's park
 * outlived `dashboard.ws_orphan_reap_grace_s` (20 s by default), or an idle or LRU eviction. Hermes
 * answers `4001 "session not found"` (`tui_gateway/session_registry.py::_sess_nowait`), and the
 * session authority the same code with `data.reason` `not_found`; another reason is a refusal of
 * its own. The stored id still resumes the chat, as the phone does (FEATURE_MAP, Reconnecting to Hermes).
 */
export function isRuntimeGone(error: unknown): boolean {
  const e = error as { code?: unknown; reason?: unknown; message?: unknown } | null
  if (e?.code === 4001 && (e.reason === undefined || e.reason === null || e.reason === 'not_found')) return true
  return typeof e?.message === 'string' && /session not found/i.test(e.message)
}

/**
 * Whether Hermes refused a turn because this connection hasn't opened the chat: the session
 * authority takes a turn only from a connection that resumed it, and a new socket after a
 * reconnect hasn't (`permission_denied`, which Hermes 0.23.6 logs as `field=subscription
 * detail=resume required`). Nothing was admitted, so once this connection has resumed the chat
 * the message goes once more, as the phone does (notifier#1433).
 */
export function asksForResume(error: unknown): boolean {
  const e = error as { reason?: unknown; message?: unknown } | null
  if (e?.reason === 'permission_denied') return true
  return typeof e?.message === 'string' && /^permission_denied\b/.test(e.message)
}

/** Hermes `session not found` on opening a chat: the chat has no stored row or live runtime left. */
export const chatGoneLine = (): string => t('This chat is no longer on your Hermes host.')
