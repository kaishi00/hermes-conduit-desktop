import { useEffect, useRef } from 'react'
import { cancelFrontDialog } from './dialogs'

/**
 * The mouse's back button, or Alt+Left, goes back one step, as the Back on
 * screen does (Eric, 2026-11-20: every submenu, all at once).
 *
 * A press answers in this order:
 * 1. A dialog or sheet in front closes, as Esc does.
 * 2. The Back button on screen nearest the pointer is pressed: any button
 *    drawing the back icon, or marked `data-back`. So a new page with a Back
 *    gets this with nothing more.
 * 3. Otherwise the newest Back a page registered with `useMouseBack`.
 *
 * Mouse software can send the Back as something else (desktop#755): Windows'
 * browser-backward command or a Mac's swipe back reach the page from the main
 * process (navigateBack.ts), and a Mac's ⌘[ is a Back as in Safari. One press
 * that arrives both ways goes back once.
 *
 * A Mac trackpad's two-finger swipe right is a Back too, as in Safari and Chrome
 * (desktop#900). Electron's window `swipe` only sees a three-finger swipe, and
 * only when Trackpad settings ask for one, so the swipe is read here from the
 * wheel events it makes: see `swipeStep`.
 */
const backs: Array<{ current: () => void }> = []

/** The handler a page registered most recently. */
export function currentBack(): (() => void) | undefined {
  return backs.at(-1)?.current
}

/** True for the mouse's back button: button 3, as Chromium reports XButton1. */
export function isBackButton(event: { button: number }): boolean {
  return event.button === 3
}

/** What counts as a Back on screen. */
export const BACK_SELECTOR = 'button[data-back], button:has(> svg[data-icon="back"])'
/** A dialog, sheet or overlay in front of the page; each closes on Esc. */
const MODAL_SELECTOR = '[aria-modal="true"], .shortcuts-backdrop, .picture-viewer, .page-full, .model-picker'

interface Node {
  parentElement: Node | null
}

function depth(node: Node | null): number {
  let n = 0
  for (let at = node; at; at = at.parentElement) n++
  return n
}

/** How many ancestors `a` and `b` share: more means closer together on the page. */
function shared(a: Node, b: Node | null): number {
  if (!b) return 0
  const up = new Set<Node>()
  for (let at: Node | null = a; at; at = at.parentElement) up.add(at)
  for (let at: Node | null = b; at; at = at.parentElement) if (up.has(at)) return depth(at)
  return 0
}

/**
 * Of the Backs on screen, the one nearest `near` (where the pointer or focus
 * is): the one sharing the most ancestors with it, and on a tie the last in
 * the page, which is the one drawn over the others.
 */
export function nearestBack<T extends Node>(candidates: T[], near: Node | null): T | undefined {
  let best: T | undefined
  let bestScore = -1
  for (const candidate of candidates) {
    const score = shared(candidate, near)
    if (score >= bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function shown(element: HTMLElement): boolean {
  if ((element as HTMLButtonElement).disabled) return false
  if (element.closest('[inert], [aria-hidden="true"]')) return false
  return element.getClientRects().length > 0
}

function backsOnScreen(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(BACK_SELECTOR)].filter(shown)
}

/** Goes back one step; false when nothing on screen answers. */
function goBack(near: EventTarget | null): boolean {
  const target = near instanceof Element ? near : null
  // A Conduit dialog cancels on its own, so a sheet under it stays open.
  if (cancelFrontDialog()) return true
  const modals = [...document.querySelectorAll<HTMLElement>(MODAL_SELECTOR)].filter(m => m.getClientRects().length > 0)
  const modal = modals.at(-1)
  if (modal) {
    const inside = nearestBack(backsOnScreen(modal), target)
    if (inside) inside.click()
    // The sheets close on Esc; send it where the focus is so the sheet's own handler sees it.
    else (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return true
  }
  const button = nearestBack(backsOnScreen(document), target)
  if (button) {
    button.click()
    return true
  }
  const back = currentBack()
  if (!back) return false
  back()
  return true
}

/** Whether a back press now would do anything, so Chromium's own default is held back only then. */
function answers(): boolean {
  return !!(document.querySelector(MODAL_SELECTOR) || backsOnScreen(document).length || currentBack())
}

/** How close a press from another path must follow one to be the same press arriving twice. */
export const SAME_PRESS_MS = 500

/** The paths a Back press arrives by. */
export type BackSource = 'button' | 'key' | 'window' | 'swipe'

/**
 * Whether a press is the one just answered arriving again by another path: Windows may send a mouse's Back as
 * button 3 and as the browser-backward command both, and a Mac swipe may reach the page as wheel events and as
 * the window's swipe. Two presses by the same path are two presses, and so are a swipe and a mouse button.
 */
export function samePress(last: { source: BackSource; at: number } | null, source: BackSource, at: number): boolean {
  if (!last || last.source === source || at - last.at >= SAME_PRESS_MS) return false
  return (last.source === 'window' || source === 'window') && last.source !== 'key' && source !== 'key'
}

/** Text the keyboard edits, where a Mac's Option+Left moves by a word. */
function editsText(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))
}

/** How far two fingers move right, in pixels of sideways scroll, before the swipe is a Back. */
export const SWIPE_BACK_PX = 120
/** A pause in wheel events this long ends a swipe; the glide after the fingers lift comes without one. */
export const SWIPE_GAP_MS = 200

/** One trackpad swipe as it builds up: its sideways and up-down travel, and whether it is spent. */
export interface SwipeGesture {
  /** When its last wheel event came. */
  at: number
  /** Sideways travel so far; fingers moving right make it negative. */
  x: number
  /** Up-down travel so far. */
  y: number
  /** It went Back, or scrolled something sideways, so the rest of it does nothing more. */
  spent: boolean
}

/**
 * Feeds one wheel event into the swipe it belongs to. `dx` is the fingers' sideways travel, negative to the
 * right (the wheel's deltaX under Natural scrolling), and `scrolls` whether something under the pointer would
 * scroll with it. The swipe goes Back once, when the fingers have moved right far enough, mostly sideways, and
 * nothing under them scrolled: a swipe that scrolls a code block or the board never goes Back, even once that
 * reaches its left edge. A pause ends the swipe, so the glide after a Back can't go back a second time, and so
 * does turning sideways from an up-down scroll, so a swipe straight after scrolling the chat still counts.
 */
export function swipeStep(
  gesture: SwipeGesture | null,
  event: { at: number; dx: number; dy: number; scrolls: boolean }
): { gesture: SwipeGesture; back: boolean } {
  const sideways = Math.abs(event.dx) > Math.abs(event.dy)
  const turned = !!gesture && !gesture.spent && sideways && gesture.y > Math.abs(gesture.x)
  const fresh = !gesture || turned || event.at - gesture.at > SWIPE_GAP_MS
  const next: SwipeGesture = fresh
    ? { at: event.at, x: 0, y: 0, spent: false }
    : { ...gesture, at: event.at }
  if (next.spent) return { gesture: next, back: false }
  if (event.dx < 0 && event.scrolls) return { gesture: { ...next, spent: true }, back: false }
  next.x += event.dx
  next.y += Math.abs(event.dy)
  const back = -next.x >= SWIPE_BACK_PX && -next.x > 2 * next.y
  return { gesture: back ? { ...next, spent: true } : next, back }
}

interface Scroller {
  parentElement: Scroller | null
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}

/**
 * Whether something from `target` up would scroll `toward` with a sideways wheel: it isn't at that edge yet and
 * may scroll sideways (`overflow-x` auto or scroll, or the page's own scroller, `root`).
 */
export function scrollsToward(
  target: Scroller | null,
  toward: 'left' | 'right',
  overflowX: (element: Scroller) => string,
  root: Scroller | null = null
): boolean {
  for (let at = target; at; at = at.parentElement) {
    const room = toward === 'left' ? at.scrollLeft : at.scrollWidth - at.clientWidth - at.scrollLeft
    if (room < 1 || at.scrollWidth <= at.clientWidth) continue
    const overflow = overflowX(at)
    if (overflow === 'auto' || overflow === 'scroll' || at === root) return true
  }
  return false
}

const overflowX = (element: Scroller): string => getComputedStyle(element as Element).overflowX

/** Pixels per line, for a wheel that counts lines (WheelEvent.DOM_DELTA_LINE). */
const LINE_PX = 16

let listening = false
/** Listens for the back button and Alt+Left; main.tsx calls it once per window. */
export function installMouseBack(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  const mac = window.conduit?.platform === 'darwin'
  let last: { source: BackSource; at: number } | null = null
  const press = (source: BackSource, near: EventTarget | null): boolean => {
    const at = performance.now()
    if (samePress(last, source, at)) return true
    last = { source, at }
    return goBack(near)
  }
  // Where the pointer last was, for a press from the window, which carries no target.
  let pointer: EventTarget | null = null
  window.addEventListener('pointerover', event => (pointer = event.target), { passive: true })
  // Chromium would navigate on mousedown's default; nothing here has history to go back to.
  window.addEventListener('mousedown', event => {
    if (isBackButton(event) && answers()) event.preventDefault()
  })
  window.addEventListener('mouseup', event => {
    if (!isBackButton(event)) return
    if (press('button', event.target)) event.preventDefault()
  })
  // Alt+Left, the keyboard's Back in a browser, and a Mac's ⌘[. On a Mac, Option+Left in text moves by a word.
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.shiftKey) return
    const altLeft = event.key === 'ArrowLeft' && event.altKey && !event.ctrlKey && !event.metaKey && !(mac && editsText(event.target))
    const cmdBracket = mac && event.key === '[' && event.metaKey && !event.altKey && !event.ctrlKey
    if (!altLeft && !cmdBracket) return
    if (press('key', document.activeElement)) event.preventDefault()
  })
  // Windows' browser-backward command and a Mac's swipe back, from the main process.
  window.conduit?.onNavigateBack?.(() => {
    press('window', pointer ?? document.activeElement)
  })
  // A Mac trackpad's two-finger swipe right. Pinch (ctrl) and a mouse's Shift+wheel aren't swipes.
  if (mac) {
    let swipe: SwipeGesture | null = null
    // Without Natural scrolling a swipe right scrolls right, so its deltaX turns positive. Read again on focus,
    // since the setting may have changed while Conduit was in the background.
    let natural = true
    const readNatural = () => void window.conduit?.naturalScroll?.().then(on => (natural = on), () => undefined)
    readNatural()
    window.addEventListener('focus', readNatural)
    window.addEventListener(
      'wheel',
      event => {
        if (event.ctrlKey || event.shiftKey || event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return
        const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : 1
        const dx = event.deltaX * scale * (natural ? 1 : -1)
        const target = event.target instanceof Element ? event.target : null
        const step = swipeStep(swipe, {
          at: performance.now(),
          dx,
          dy: event.deltaY * scale,
          // The content scrolls left when the fingers go right under Natural scrolling, right without it.
          scrolls: dx < 0 && scrollsToward(target, natural ? 'left' : 'right', overflowX, document.scrollingElement)
        })
        swipe = step.gesture
        if (step.back) press('swipe', event.target)
      },
      { passive: true }
    )
  }
}

/** While `onBack` is given, a back press with no Back on screen calls it. */
export function useMouseBack(onBack: (() => void) | null | undefined): void {
  const latest = useRef(onBack)
  latest.current = onBack
  const on = !!onBack
  useEffect(() => {
    if (!on) return
    installMouseBack()
    const entry = { current: () => latest.current?.() }
    backs.push(entry)
    return () => {
      const at = backs.lastIndexOf(entry)
      if (at >= 0) backs.splice(at, 1)
    }
  }, [on])
}
