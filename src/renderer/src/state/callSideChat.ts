/**
 * A live call started from a long chat runs its requests in a side chat, as
 * the phone's do (hermes-conduit notifier issue 1247; Eric, 2026-12-03). A
 * long chat compresses often, and a call joined to it went silent for a
 * minute or more each time. The chat stays the call's home: the call is
 * seeded from it, kept with it and carded there, and at hang-up the plugin
 * recaps the call to it (`side_chat_id` on the save). The side chat is filed
 * under the home as one of the call's jobs. A short chat is joined as before.
 */
import { gateway, GatewayError } from '../gateway'
import { parseSessionUsage, sessionUsagePath, type ContextWindow } from './context'
import { STATUS_PATH, pluginStatus } from './plugin'
import { dashboardProfilePath } from './dashboardProfile'

/** The plugin recaps a side chat call to its chat (notifier#1275); without it the call stays in the chat. */
export const SIDE_CHAT_CAPABILITY = 'voice-side-chat-recap'
/** The plugin also recaps a resumed call's new side chat turns to its home (hermes-conduit#3916, notifier#1366). */
export const RESUME_SIDE_CHAT_CAPABILITY = 'voice-resume-side-chat-recap'
/** A chat this full is long: half of Hermes' default compression point (half the model's window). */
export const CONTEXT_SHARE = 0.25
/** The most a call's start waits to learn whether the chat compressed. */
export const USAGE_WAIT_MS = 1500

/** The phone's CallSideChat.isLong: compressed at least once, or past a quarter of its window. */
export function isLongChat(context: ContextWindow | null | undefined, compressions: number | null): boolean {
  if (compressions !== null && compressions > 0) return true
  if (!context || context.max <= 0 || context.used <= 0) return false
  return context.used >= context.max * CONTEXT_SHARE
}

/**
 * Whether a live call in the chat `chatId` runs its requests in a side chat: the host can recap it, and the chat is
 * long by its context reading or, failing that, its compressions (waited for briefly). A call from Hermes answered
 * in its chat and a new chat never do; a resumed call asks as a new one would, but for the capability that recaps a
 * resumed call's new turns (its chat is still its home; hermes-conduit issue 3916).
 */
export async function callWantsSideChat(
  profile: string | undefined,
  chatId: string | null | undefined,
  context: ContextWindow | null | undefined,
  wait = USAGE_WAIT_MS,
  resume = false
): Promise<boolean> {
  if (!chatId) return false
  const capability = resume ? RESUME_SIDE_CHAT_CAPABILITY : SIDE_CHAT_CAPABILITY
  const timeout = <T>(promise: Promise<T>): Promise<T | null> =>
    Promise.race([promise.catch(() => null), new Promise<null>(resolve => setTimeout(() => resolve(null), wait))])
  const [status, usage] = await Promise.all([
    timeout(gateway.http('GET', dashboardProfilePath(STATUS_PATH, profile), undefined, wait)),
    isLongChat(context, null) ? Promise.resolve(null) : timeout(gateway.http('GET', sessionUsagePath(chatId, profile), undefined, wait))
  ])
  const reported = pluginStatus(status)
  if (reported.state !== 'reported' || !reported.capabilities.includes(capability)) return false
  return isLongChat(context, usage ? parseSessionUsage(usage).compressions : null)
}

/** The phone's word-for-word budget for what a side chat's first request carries. */
const CONTEXT_TURNS = 24
const CONTEXT_CHARACTERS = 6000
const TURN_CHARACTERS = 1200

/** The home's latest turns as lines, within the budget; '' when it has none. */
export function homeLines(turns: { role: 'user' | 'assistant'; text: string }[]): string {
  const kept: string[] = []
  let total = 0
  for (const turn of turns.slice(-CONTEXT_TURNS).reverse()) {
    const text = turn.text.split(/\s+/).filter(Boolean).join(' ')
    if (!text) continue
    const clipped = text.length > TURN_CHARACTERS ? `${text.slice(0, TURN_CHARACTERS - 1)}…` : text
    const line = `${turn.role === 'user' ? 'User' : 'Assistant'}: ${clipped}`
    if (kept.length && total + line.length > CONTEXT_CHARACTERS) break
    kept.unshift(line)
    total += line.length
  }
  return kept.join('\n')
}

/**
 * The phone's sideChatContextBlock, after the first request. Read by Hermes, not shown: not translated.
 * `scheduledRun`: a scheduled job's run placed the call, and its chat takes no messages (hermes-conduit issue 4376).
 */
export function sideChatContextBlock(lines: string, title: string | undefined, scheduledRun = false): string {
  if (!lines) return ''
  const named = (title ?? '').trim()
  if (scheduledRun) {
    const run = named ? `the scheduled job run "${named}"` : "a scheduled job's run"
    return `\n\n[This call was placed by ${run}, whose chat takes no messages, so its requests run here. The run's latest messages, for context only:]\n${lines}`
  }
  const chat = named ? `the chat "${named}"` : 'the chat'
  return `\n\n[This call started in ${chat}, which is long, so its requests run here. Its latest messages, for context only:]\n${lines}`
}

/** A call's words in its side chat carry voice's mark, so the plugin archives it once answered (voice_archive). */
export const sideChatWords = (words: string) => `(voice) ${words}`

/**
 * A call from a long chat goes on in the side chat of that chat's last call when that call ended this recently and
 * the side chat hasn't compressed, so hanging up and calling again keeps everything Hermes did and heard (Eric,
 * 2026-12-13, the phone's CallSideChat.continueWindow).
 */
export const CONTINUE_WINDOW_MS = 60 * 60 * 1000
const SIDE_CHATS_KEY = 'conduit.voice.callSideChats'
const KEPT_SIDE_CHATS = 20

type SideChatRecord = { profile: string; home: string; side: string; at: number }

function sideChatRecords(): SideChatRecord[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SIDE_CHATS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(
          (r): r is SideChatRecord =>
            !!r && typeof r.profile === 'string' && typeof r.home === 'string' && typeof r.side === 'string' && typeof r.at === 'number'
        )
      : []
  } catch {
    return []
  }
}

/** Keeps `side` as the side chat of `home`'s call on `profile`, as of `at` (its call's end, or now while it runs). */
export function rememberSideChat(profile: string | undefined, home: string, side: string, at = Date.now()): void {
  const key = profile ?? ''
  const kept = sideChatRecords().filter(r => !(r.profile === key && r.home === home))
  kept.push({ profile: key, home, side, at })
  try {
    localStorage.setItem(SIDE_CHATS_KEY, JSON.stringify(kept.slice(-KEPT_SIDE_CHATS)))
  } catch {
    // Storage full or off: the next call makes a new side chat, as before.
  }
}

/** The side chat of `home`'s last call on `profile`, when that call ended within the window; null otherwise. */
export function rememberedSideChat(profile: string | undefined, home: string, now = Date.now()): string | null {
  const key = profile ?? ''
  const record = sideChatRecords().findLast(r => r.profile === key && r.home === home)
  if (!record) return null
  const gap = now - record.at
  return gap >= 0 && gap <= CONTINUE_WINDOW_MS ? record.side : null
}

/**
 * The side chat a new call from `home` goes on in: its last call's, within the window, unless it has compressed (a
 * long side chat would pause the call as its home did). An unread usage doesn't count as long, as for a home.
 */
export async function continuingSideChat(profile: string | undefined, home: string, wait = USAGE_WAIT_MS): Promise<string | null> {
  const side = rememberedSideChat(profile, home)
  if (!side) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const gone = Symbol('gone')
  const usage = await Promise.race([
    gateway
      .http('GET', sessionUsagePath(side, profile), undefined, wait)
      // Hermes has no row for it (deleted elsewhere): a new side chat, not a dead one for the rest of the hour.
      .catch((error: unknown) => (error instanceof GatewayError && error.code === 404 ? gone : null)),
    new Promise<null>(resolve => (timer = setTimeout(() => resolve(null), wait)))
  ]).finally(() => clearTimeout(timer))
  if (usage === gone) return null
  return usage && parseSessionUsage(usage).compressions > 0 ? null : side
}
