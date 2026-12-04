/**
 * The recording's keys (issue 1173). ⌘⇧R on a Mac, Ctrl+Shift+R elsewhere
 * (shortcuts.ts, the `record` action), starts a recording in the composer on
 * screen, as its microphone button does, and pressed again ends it as Enter
 * does: Dictate, its words in the draft to read over (Send while dictating,
 * desktop#65). ⌘Enter, Ctrl+Enter elsewhere, while it records sends it as a
 * voice message, the strip's Send voice message; Enter stays Dictate.
 */

import { commandHeld, type EnterPress } from './returnKey'

/** Sent to a composer's `.composer-wrap`: start a recording there, or end the one running as Dictate. */
export const RECORD_EVENT = 'conduit:record'

/** Whether this press is ⌘Enter (Ctrl+Enter off a Mac): while a recording runs, it sends it as a voice message. */
export function sendsVoice(event: EnterPress, mac: boolean): boolean {
  if (event.key !== 'Enter' || event.isComposing || event.altKey || event.shiftKey) return false
  return commandHeld(event, mac)
}

/** What `recordTarget` reads of a composer. */
export interface RecordCandidate {
  /** The focus is inside it. */
  focused: boolean
  /** It is drawn: a hidden tab's or a closed pane's composer isn't. */
  shown: boolean
  /** A recording runs in it, drawn or not: the key ends that one first. */
  recording?: boolean
}

/**
 * The composer the key is for: one recording, so a recording left running in a section switched away from
 * can still be ended; else the one with the focus, else the first on screen; -1 when none is.
 */
export function recordTarget(candidates: readonly RecordCandidate[]): number {
  const recording = candidates.findIndex(c => c.recording && c.shown)
  if (recording >= 0) return recording
  const hiddenRecording = candidates.findIndex(c => c.recording)
  if (hiddenRecording >= 0) return hiddenRecording
  const focused = candidates.findIndex(c => c.focused && c.shown)
  if (focused >= 0) return focused
  return candidates.findIndex(c => c.shown)
}

/** Whether a composer in this page records, drawn or not: a chat docked over it doesn't take the key from it. */
export function recordsHere(doc: Document = document): boolean {
  return !!doc.querySelector('.composer-wrap[data-recording]')
}

/** Passes the key to the composer it is for in this page. False when the page has none on screen. */
export function pressRecord(doc: Document = document): boolean {
  const wraps = [...doc.querySelectorAll<HTMLElement>('.composer-wrap')]
  const active = doc.activeElement
  // A section kept mounted while another shows (KeptPane) is inert and keeps its layout, so it still has rects.
  const shown = (wrap: HTMLElement) => wrap.getClientRects().length > 0 && !wrap.closest('[inert]')
  const at = recordTarget(
    wraps.map(wrap => ({ focused: !!active && wrap.contains(active), shown: shown(wrap), recording: wrap.hasAttribute('data-recording') }))
  )
  if (at < 0) return false
  wraps[at]!.dispatchEvent(new CustomEvent(RECORD_EVENT))
  return true
}

/**
 * Where the record key goes when a chat is docked over this page's: a recording still running here is ended
 * first; else the docked chat's page records, and when that page can't be reached, this page's composer does.
 */
export async function recordWithDock(tellDocked: () => Promise<boolean>, doc: Document = document): Promise<boolean> {
  if (recordsHere(doc)) return pressRecord(doc)
  if (await tellDocked()) return true
  return pressRecord(doc)
}
