/**
 * Hermes' profile-wide approval mode (`approvals.mode`, Settings > Approvals &
 * safety). Off is YOLO for every chat in the profile: Hermes runs tool actions
 * without asking whatever a chat's own YOLO switch says, so the chat shows
 * YOLO on and the switch can't turn it off (issue 1061, the phone's
 * globalYoloFloor).
 */
import { configPath, valueAt } from './profileConfig'

/** True when the profile's approval mode holds YOLO on for every chat. */
export const approvalsOff = (mode: string | undefined | null): boolean => (mode ?? '').trim().toLowerCase() === 'off'

/** A chat's YOLO as Hermes applies it: its own switch, or the profile's approval mode off. */
export const yoloOn = (chat: { yolo?: boolean; approvalMode?: string }): boolean => chat.yolo === true || approvalsOff(chat.approvalMode)

/** The mode a profile's config holds, or undefined when it says none. */
export function approvalModeIn(config: unknown): string | undefined {
  const mode = valueAt(config, 'approvals.mode')
  // YAML reads a bare off as false.
  if (mode === false) return 'off'
  return typeof mode === 'string' && mode ? mode : undefined
}

/** Reads a profile's approval mode from its config. */
export async function readApprovalMode(http: (method: 'GET', path: string) => Promise<unknown>, profile: string | undefined): Promise<string | undefined> {
  return approvalModeIn(await http('GET', configPath(profile ?? '')))
}

const KEY = 'conduit.approvalModeSaved'
const EVENT = 'conduit:approval-mode-saved'

/** Settings saved a profile's approval mode: every window's chats in that profile read it again. */
export function noteApprovalModeSaved(profile: string): void {
  const name = profile || 'default'
  try {
    // A changing value, so another window's storage event fires even for the same profile twice.
    localStorage.setItem(KEY, JSON.stringify({ profile: name, at: Date.now() }))
  } catch {
    // This window still hears it below.
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: name }))
}

/** Calls `saved` with the profile whose approval mode Settings saved, here or in another window. */
export function onApprovalModeSaved(saved: (profile: string) => void): () => void {
  const local = (event: Event) => saved(String((event as CustomEvent).detail ?? 'default'))
  const stored = (event: StorageEvent) => {
    if (event.key !== KEY || !event.newValue) return
    try {
      const { profile } = JSON.parse(event.newValue) as { profile?: unknown }
      saved(typeof profile === 'string' && profile ? profile : 'default')
    } catch {
      // Not ours.
    }
  }
  window.addEventListener(EVENT, local)
  window.addEventListener('storage', stored)
  return () => {
    window.removeEventListener(EVENT, local)
    window.removeEventListener('storage', stored)
  }
}

/**
 * The composer's YOLO mark for a chat, or undefined while YOLO is off. Turn off is the chat's own
 * switch, so it's left out while the profile's mode holds YOLO on (`held`).
 */
export function yoloMark(chat: { yolo?: boolean; approvalMode?: string }, turnOff?: () => void): { onTurnOff?: () => void; held: boolean } | undefined {
  if (!yoloOn(chat)) return undefined
  const held = approvalsOff(chat.approvalMode)
  return { held, onTurnOff: held ? undefined : turnOff }
}
