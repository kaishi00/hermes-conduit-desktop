import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PendingRequest } from '../../../shared/ipc'
import { approvalView, clarifyQuestions } from './needsYou'
import { inputPromptView } from './inputPrompts'
import { t } from '../../../shared/i18n'

/**
 * A card Hermes waits on, as a screen reader meets it (issue 4602): when one
 * comes into the chat on screen it's said out loud once, as the phone says a
 * confirmation ("Hermes asks: …", PresentedConfirmPanel.swift), and the
 * keyboard moves to it, so NVDA or Narrator reads it and its choices are the
 * next stops. Hermes is paused until it's answered, so this is the one place
 * worth going to; still, the keyboard moves only from where the user waits on
 * the reply (the chat, an empty composer, nowhere), never out of a draft,
 * another card or a menu.
 */

/** The words said once a card comes in. */
export function requestAnnouncement(request: PendingRequest): string {
  const input = inputPromptView(request)
  if (input) return `${t('Input needed')}: ${input.title}`
  if (request.method === 'approval') {
    const { description } = approvalView(request.params)
    return description ? `${t('Needs your OK')}: ${description}` : t('Needs your OK')
  }
  const questions = clarifyQuestions(request.params)
  const first = questions[0]?.question
  if (!first) return t('Hermes has a question.')
  const asks = t('Hermes asks: {question}', { question: first })
  return questions.length > 1 ? `${t('{count} questions', { count: questions.length })}. ${asks}` : asks
}

const editable = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(el.type))

/**
 * Whether a card that just came in may take the keyboard from `active`: from
 * nowhere (the page itself), from the transcript, or from the composer while
 * it's empty; never from a draft, another card, a dialog or menu, or anywhere
 * else in the window (the chats list, Settings).
 */
export function mayTakeFocus(active: Element | null): boolean {
  if (!active || active === active.ownerDocument.body || active === active.ownerDocument.documentElement) return true
  if (active.closest('.ask, [role="dialog"], [role="menu"], [role="listbox"]')) return false
  if (editable(active) || (active instanceof HTMLElement && active.isContentEditable)) {
    const text = editable(active) ? active.value : active.textContent ?? ''
    return text.trim() === '' && !!active.closest('.composer-wrap')
  }
  return !!active.closest('.transcript')
}

/** How long a card's live line keeps its words, time enough for a screen reader to start on them. */
export const SAID_FOR_MS = 8000

/** Cards already said and gone to, by request id: a chat open in two places, or drawn again, doesn't say one twice. */
const met = new Set<string>()

/** For tests: forget what was said. */
export function forgetArrivals(): void {
  met.clear()
}

/**
 * Says a card once and moves the keyboard to `target` (its heading) when it
 * may; once the card goes while it holds the keyboard (answered, here or
 * elsewhere), the keyboard goes back where it was. Returns the words for the
 * card's live line, empty until it has come in.
 */
export function useRequestArrival(request: PendingRequest, target: RefObject<HTMLElement | null>, enabled: boolean): string {
  const [said, setSaid] = useState('')
  const from = useRef<HTMLElement | null>(null)
  // Said once: the line empties after a while, so reading down the card later doesn't meet the question twice.
  useEffect(() => {
    if (!said) return
    const quiet = setTimeout(() => setSaid(''), SAID_FOR_MS)
    return () => clearTimeout(quiet)
  }, [said])
  useEffect(() => {
    if (!enabled || met.has(request.id)) return
    met.add(request.id)
    // Filled after the line is drawn empty, so the screen reader hears it change.
    setSaid(requestAnnouncement(request))
    const doc = target.current?.ownerDocument
    if (!doc || !doc.hasFocus() || !mayTakeFocus(doc.activeElement)) return
    from.current = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null
    target.current?.focus({ preventScroll: false })
  }, [enabled, request.id])
  // A layout effect: its cleanup runs while the card is still on the page, so it can tell it held the keyboard.
  useLayoutEffect(() => {
    const card = target.current?.closest('.ask')
    return () => {
      const doc = card?.ownerDocument
      if (!doc || !card?.contains(doc.activeElement)) return
      const back = from.current
      // After the card has left the page: a next question that came in meanwhile keeps the keyboard.
      setTimeout(() => {
        if (back?.isConnected && (doc.activeElement === doc.body || !doc.activeElement)) back.focus()
      }, 0)
    }
  }, [])
  return said
}
