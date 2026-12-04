/**
 * Hermes' profile-wide approval mode (`approvals.mode`, Settings > Approvals &
 * safety, and the model panel): Manual asks before every action that needs
 * approval, Smart lets Hermes judge each action and ask when it's risky, Off
 * runs without asking. Off is YOLO for every chat in the profile: Hermes runs
 * tool actions without asking whatever a chat's own YOLO (`/yolo`) says
 * (issue 1061, the phone's globalYoloFloor).
 */
import { t } from '../../../shared/i18n'
import { configPath, valueAt } from './profileConfig'

export type ApprovalMode = 'manual' | 'smart' | 'off'

/** Hermes' modes, in the order Hermes Desktop offers them. */
export const APPROVAL_MODES: readonly ApprovalMode[] = ['manual', 'smart', 'off']

/** The mode Hermes reports, or undefined for none (an older Hermes) or one it doesn't have. */
export function approvalModeOf(raw: string | undefined | null): ApprovalMode | undefined {
  const mode = (raw ?? '').trim().toLowerCase()
  return (APPROVAL_MODES as readonly string[]).includes(mode) ? (mode as ApprovalMode) : undefined
}

/** A mode's name, as the phone and Hermes Desktop show it. */
export function approvalModeTitle(mode: ApprovalMode): string {
  return mode === 'manual' ? t('Manual') : mode === 'smart' ? t('Smart') : t('Off')
}

/** The model chip's mark for each mode: a raised hand asks, sparkles judge, a struck shield runs without asking (the phone's ApprovalMode.symbol). */
export const APPROVAL_ICONS = { manual: 'hand', smart: 'sparkles', off: 'shieldSlash' } as const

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

/**
 * The approval mode Hermes holds for a profile, from the Webapp's session authority (`config.get
 * approvals.mode`), whose chat info never says it. Undefined when it names none of Hermes' modes.
 */
export async function readAuthorityApprovalMode(
  rpc: <T>(method: string, params: Record<string, unknown>) => Promise<T>,
  profile: string | undefined
): Promise<string | undefined> {
  const params: Record<string, unknown> = { key: 'approvals.mode' }
  if (profile) params.profile = profile
  const result = await rpc<{ value?: unknown }>('config.get', params)
  return approvalModeOf(typeof result?.value === 'string' ? result.value : undefined)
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
 * The model chip's approval mark: the mode the chat runs under (Off while its own YOLO is on, else
 * the profile's), and `held` while the profile's Off is what holds it. Undefined when neither is known.
 */
export function approvalMark(chat: { yolo?: boolean; approvalMode?: string }): { mode: ApprovalMode; held: boolean } | undefined {
  if (approvalsOff(chat.approvalMode)) return { mode: 'off', held: true }
  if (chat.yolo === true) return { mode: 'off', held: false }
  const mode = approvalModeOf(chat.approvalMode)
  return mode ? { mode, held: false } : undefined
}
