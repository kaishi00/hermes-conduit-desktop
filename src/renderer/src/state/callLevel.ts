/**
 * A call's level bars, after the phone's V2 call screen (hermes-conduit
 * Conduit/Views/LiveVoiceCallSheet.swift, V2CallLevelBars and
 * LiveVoiceOrb.motion): thin bars in an arch over a soft glow, blue while the
 * call listens, gold while Hermes speaks, grey when muted or waiting, red on
 * failure. No engine shares a playback level, so the bars move with the
 * phase; while the call listens they rise with your microphone, as the
 * phone's do where it has the level. CallLevelBars.tsx draws them.
 */
import type { CallPhase } from './call'

/** The phone's call phases (LiveVoiceCallPhase). */
export type LevelPhase = 'connecting' | 'listening' | 'speaking' | 'idle' | 'muted' | 'ending' | 'failed'

/** Every phase a desktop call bar shows: Classic's (CallPhase) and the live calls'. */
export type CallBarPhase = CallPhase | 'reconnecting' | 'ending'

/**
 * A desktop phase as the phone's: Classic's hearing and thinking are still
 * on your turn's words, so they listen; ready waits for you, as idle does.
 */
export function levelPhase(phase: CallBarPhase, muted = false): LevelPhase {
  if (phase === 'failed') return 'failed'
  if (muted || phase === 'muted') return 'muted'
  switch (phase) {
    case 'starting':
    case 'reconnecting':
      return 'connecting'
    case 'speaking':
      return 'speaking'
    case 'ready':
      return 'idle'
    case 'ending':
      return 'ending'
    default:
      return 'listening'
  }
}

/** The phone's LiveVoiceOrb.motion: scale swing either side of 1, radians a second, opacity. */
export interface LevelMotion {
  amplitude: number
  speed: number
  opacity: number
}

export function levelMotion(phase: LevelPhase): LevelMotion {
  switch (phase) {
    case 'connecting':
      return { amplitude: 0.05, speed: 1.4, opacity: 0.65 }
    case 'listening':
      return { amplitude: 0.035, speed: 1.9, opacity: 1 }
    case 'speaking':
      return { amplitude: 0.06, speed: 4.6, opacity: 1 }
    case 'ending':
      return { amplitude: 0.02, speed: 1, opacity: 0.6 }
    case 'failed':
      return { amplitude: 0, speed: 0, opacity: 0.9 }
    default:
      return { amplitude: 0, speed: 0, opacity: 0.8 }
  }
}

/** The bars' colour, as the theme's variable: the phone's conduitAura, conduitAccent, grey and red. */
export function levelTint(phase: LevelPhase): string {
  switch (phase) {
    case 'connecting':
    case 'listening':
      return 'var(--aura)'
    case 'speaking':
      return 'var(--accent)'
    case 'failed':
      return 'var(--danger)'
    default:
      return 'var(--text-4)'
  }
}

/** Whether the bars move: a phase with motion, Reduce Motion off and "Animate the call orb" on. */
export const levelMoves = (phase: LevelPhase, animate: boolean) => animate && levelMotion(phase).amplitude > 0

/**
 * One bar's height, 0...1, the phone's: an arch across the row (taller in
 * the middle) that ripples faster and higher while Hermes speaks. Listening
 * with a microphone level, low and gently rippling in silence, up to the
 * full arch at speech. Still, the arch at rest, flat when muted or waiting.
 */
export function barLevel(index: number, count: number, seconds: number, phase: LevelPhase, moves: boolean, input?: number): number {
  const position = index / Math.max(1, count - 1)
  const arch = 0.25 + 0.5 * Math.sin(position * Math.PI)
  if (!moves) return phase === 'muted' || phase === 'idle' ? 0.08 : arch * 0.6
  const motion = levelMotion(phase)
  if (phase === 'listening' && input !== undefined && Number.isFinite(input)) {
    const ripple = 0.5 + 0.5 * Math.sin(seconds * motion.speed * 2 + position * 9)
    const lift = 0.2 + 0.8 * Math.max(0, Math.min(1, input))
    return Math.max(0.06, Math.min(1, arch * lift * (0.75 + 0.25 * ripple)))
  }
  const swing = motion.amplitude * 8
  const ripple = 0.6 * Math.sin(seconds * motion.speed * 2 + position * 9) + 0.4 * Math.sin(seconds * motion.speed * 3.1 + position * 23)
  return Math.max(0.06, Math.min(1, arch + ripple * swing * arch))
}

/** The glow's breath, 0...1, slow and steady while the bars move. */
export const glowBreath = (seconds: number, moves: boolean) => (moves ? 0.5 + 0.5 * Math.sin(seconds * 1.3) : 0.5)

/** "Animate the call orb" in Settings › Voice, on this computer (on by default): the phone's switch and key, which its bars follow too. */
export const ANIMATE_CALL_KEY = 'conduit.voice.animateCallOrb'
/** Sent on the window when the switch changes, so a call on screen follows it at once. */
export const ANIMATE_CALL_EVENT = 'conduit:animate-call-orb'
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
export function animatesCall(storage: Storage = localStorage): boolean {
  try {
    return storage.getItem(ANIMATE_CALL_KEY) !== 'off'
  } catch {
    return true
  }
}
export function setAnimatesCall(on: boolean, storage: Storage = localStorage): void {
  try {
    storage.setItem(ANIMATE_CALL_KEY, on ? 'on' : 'off')
  } catch {
    // Private storage: the default stands.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ANIMATE_CALL_EVENT))
}
