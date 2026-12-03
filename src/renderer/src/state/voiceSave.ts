/**
 * Saved live calls, after the phone's VoiceHistory: a live call never runs a
 * Hermes turn, so nothing on the host records it. When the call ends, the
 * plugin's `voice/sessions` route keeps its finished turns with the chat it
 * was attached to (or, with no chat yet, as a call of its own under Voice in
 * Sessions). Shared by every live voice mode, on unless switched off.
 */
import { gateway } from '../gateway'
import { withProfile } from './gptLive'

export const SESSIONS_PATH = '/api/plugins/conduit_push/voice/sessions'
/** The plugin's caps: turns per request and characters per turn. */
const MAX_TURNS = 500
const MAX_TURN_CHARACTERS = 16_000

export type LiveEngine = 'gpt-live' | 'grok-live' | 'gemini-live' | 'qwen-live' | 'local-live'
export interface CallTurn {
  role: 'user' | 'assistant'
  text: string
  /** Seconds since 1970, when it was said. */
  at: number
}

/** A call's id: the plugin skips turns it already holds under it, so a retry never doubles them. */
export const newCallId = () => `desktop-${crypto.randomUUID()}`

/** A saved call picked up again (Resume call): its id and turns, and how many the host holds. */
export interface CallResume {
  callId: string
  turns: { role: 'user' | 'assistant'; text: string }[]
  /** Where the new turns' numbers start, so they continue the saved ones. */
  from: number
}

/**
 * The request body: finished turns in order, numbered from `from` (0, or after a resumed call's); null when there's
 * nothing to keep. `ringId`, a call from Hermes answered here, goes with the chat: the host then hands the chat what
 * was said on the call (notifier#1205), as the phone's saves do.
 */
export function saveBody(
  callId: string,
  engine: LiveEngine,
  turns: CallTurn[],
  chatId?: string | null,
  from = 0,
  ringId?: string | null,
  sideChatId?: string | null
): Record<string, unknown> | null {
  const kept = turns.map(turn => ({ ...turn, text: turn.text.trim() })).filter(turn => turn.text)
  if (!kept.length) return null
  const body: Record<string, unknown> = {
    call_id: callId,
    engine,
    turns: kept.slice(0, MAX_TURNS).map((turn, index) => ({
      index: from + index,
      role: turn.role,
      text: turn.text.slice(0, MAX_TURN_CHARACTERS),
      at: Math.round(turn.at)
    }))
  }
  if (chatId) body.chat_id = chatId
  if (chatId && ringId) body.ring_id = ringId
  // A long chat's call ran its requests here: the host recaps the call to its chat (notifier issue 1247).
  if (chatId && sideChatId) body.side_chat_id = sideChatId
  return body
}

/** Keeps the call's transcript on the host; a host without the route (or a failure) loses only the copy. */
export async function saveCall(
  profile: string | undefined,
  callId: string,
  engine: LiveEngine,
  turns: CallTurn[],
  chatId?: string | null,
  from = 0,
  ringId?: string | null,
  sideChatId?: string | null
): Promise<boolean> {
  if (!savesCalls()) return false
  const body = saveBody(callId, engine, turns, chatId, from, ringId, sideChatId)
  if (!body) return false
  try {
    await gateway.http('POST', withProfile(SESSIONS_PATH, profile), body)
    return true
  } catch {
    return false
  }
}

const SAVE_KEY = 'conduit.liveSaveCalls'

/** On unless switched off, as on the phone. */
export function savesCalls(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setSavesCalls(on: boolean): void {
  try {
    if (on) localStorage.removeItem(SAVE_KEY)
    else localStorage.setItem(SAVE_KEY, 'false')
  } catch {
    // On next time.
  }
}
