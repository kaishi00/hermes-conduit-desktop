import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Panels that slide in and out instead of appearing and vanishing at once
 * (docs/design/animation-libraries.md in hermes-conduit, "Where motion would
 * go": panels). CSS can't animate something React unmounts, so a closing
 * panel is held on screen, inert, until its slide out ends.
 *
 * - `start`: a column on the window's leading side (the chats and bots
 *   lists, Ctrl+\). It slides out to the left as the chat widens.
 * - `end`: a column on the trailing side (Work, Artifacts, Files, the
 *   shared browser, a chat beside, the Workbench).
 * - `pop`: a sheet or a card over the chat, which fades and settles in.
 *
 * Only a change while mounted moves: a panel already open when its pane is
 * drawn shows at once. Swapping one open panel for another (the side
 * panel's tabs, Browser to Work) doesn't slide: the new one grows or
 * shrinks from the old one's width as its content fades in (`swap`).
 * Under Reduce Motion nothing moves.
 */
export type PanelEdge = 'start' | 'end' | 'pop'

export const PANEL_OPEN_MS = 220
export const PANEL_CLOSE_MS = 170
const OPEN_EASE = 'cubic-bezier(0.2, 0, 0, 1)'
const CLOSE_EASE = 'cubic-bezier(0.4, 0, 1, 1)'

/** The box a slide moves: the panel's width and its margins. */
export type PanelBox = {
  width: number
  marginLeft: number
  marginRight: number
}

/**
 * The keyframes of a panel opening (closing plays them backwards). A side
 * panel's negative margin takes its column away from the row, so the chat
 * beside it widens, while `translate` carries it out past its edge and a
 * clip hides what crosses into the rail or past the window. Each runs on
 * the same easing, so they stay in step. `translate` and `scale` are their
 * own properties, so they add to a panel's `transform` instead of replacing
 * it (the model card's centering).
 */
export function panelKeyframes(edge: PanelEdge, box: PanelBox): Keyframe[] {
  if (edge === 'pop') {
    return [
      { opacity: 0, scale: '0.97', translate: '0 6px' },
      { opacity: 1, scale: '1', translate: '0 0' }
    ]
  }
  const taken = Math.max(0, box.width + box.marginLeft + box.marginRight)
  if (edge === 'start') {
    return [
      {
        marginRight: `${box.marginRight - taken}px`,
        translate: `${-taken}px 0`,
        clipPath: `inset(0 0 0 ${taken}px)`
      },
      {
        marginRight: `${box.marginRight}px`,
        translate: '0 0',
        clipPath: 'inset(0 0 0 0px)'
      }
    ]
  }
  return [
    {
      marginLeft: `${box.marginLeft - taken}px`,
      translate: `${taken}px 0`,
      clipPath: `inset(0 ${taken}px 0 0)`
    },
    {
      marginLeft: `${box.marginLeft}px`,
      translate: '0 0',
      clipPath: 'inset(0 0px 0 0)'
    }
  ]
}

export const PANEL_SWAP_MS = 220

/**
 * A swap's keyframes: the new panel starts at the old one's width, so the
 * chat beside it eases to its new width rather than jumping, and its
 * content fades in over the first part of it.
 */
export function swapKeyframes(from: number, to: number): Keyframe[] {
  return [
    { width: `${from}px`, opacity: 0, offset: 0 },
    { opacity: 1, offset: 0.6 },
    { width: `${to}px`, opacity: 1, offset: 1 }
  ]
}

/** Whether the system asks for less motion. */
export function motionStill(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  } catch {
    return false
  }
}

function boxOf(element: HTMLElement): PanelBox {
  const style = getComputedStyle(element)
  return {
    width: element.getBoundingClientRect().width,
    marginLeft: parseFloat(style.marginLeft) || 0,
    marginRight: parseFloat(style.marginRight) || 0
  }
}

/**
 * Starts a panel's slide in or out: its animations, none where it can't
 * move. A sheet on a backdrop has two, the backdrop's fade and the sheet's
 * settle, and both are returned so a turn-around stops both.
 */
function slide(element: HTMLElement, edge: PanelEdge, opening: boolean, beside = 0): Animation[] {
  if (typeof element.animate !== 'function') return []
  const timing: KeyframeAnimationOptions = {
    duration: opening ? PANEL_OPEN_MS : PANEL_CLOSE_MS,
    easing: opening ? OPEN_EASE : CLOSE_EASE,
    direction: opening ? 'normal' : 'reverse',
    fill: opening ? 'none' : 'forwards'
  }
  // A panel above the chat already fills its row. Avoid sliding over the list.
  if (edge === 'end' && element.parentElement?.parentElement?.querySelector(':scope > .panel-height')) {
    return [element.animate([{ opacity: 0 }, { opacity: 1 }], timing)]
  }
  const sheet = edge === 'pop' && element.classList.contains('shortcuts-backdrop') ? (element.firstElementChild as HTMLElement | null) : null
  if (sheet && typeof sheet.animate === 'function') {
    return [
      sheet.animate(
        panelKeyframes('pop', boxOf(sheet)).map(({ opacity: _opacity, ...frame }) => frame),
        timing
      ),
      element.animate([{ opacity: 0 }, { opacity: 1 }], timing)
    ]
  }
  const box = boxOf(element)
  // What slides in and out beside it (the list's divider) is taken with it, so nothing else jumps by it.
  return [element.animate(panelKeyframes(edge, { ...box, width: box.width + beside }), timing)]
}

/** The width of the element just after the holder, with its margins: a divider kept while the panel is (desktop#860). */
function besideWidth(holder: HTMLElement | null): number {
  const next = holder?.nextElementSibling
  return next instanceof HTMLElement ? boxOf(next).width + boxOf(next).marginLeft + boxOf(next).marginRight : 0
}

/**
 * A panel's presence: `present` stays true while a closing panel slides
 * out (`leaving`), and `holder` is the element whose first child is the
 * panel. A display: contents wrapper (or the lists' keeper) holds it, so
 * the panel keeps its place in the row and every rule that lays it out.
 */
export function usePanelPresence(
  shown: boolean,
  edge: PanelEdge,
  /** The element after the holder is shown only with the panel (the list's divider): it slides with it. */
  options: { withNext?: boolean } = {}
): {
  holder: RefObject<HTMLDivElement | null>
  present: boolean
  leaving: boolean
} {
  const holder = useRef<HTMLDivElement>(null)
  const [was, setWas] = useState(shown)
  const [leaving, setLeaving] = useState(false)
  // Flipped this render: a close holds the panel before it's taken off screen.
  let holding = leaving
  if (was !== shown) {
    holding = !shown && !motionStill()
    setWas(shown)
    setLeaving(holding)
  }
  // The last slide's animations. A finished close keeps its closed pose
  // (fill: forwards) until the next slide cancels it: a list's keeper only
  // hides, so its element comes back, and must come back without that pose.
  const running = useRef<Animation[]>([])
  // The `shown` the last slide started from. A ref rather than a one-shot
  // flag, so StrictMode's second effect run on mount still sees no flip.
  const lastShown = useRef(shown)
  // A swap's animation, kept apart from the slides. A close mid-swap pauses it, so the panel
  // slides out at the width and fade it had reached rather than snapping to its own first, and a
  // reopen before it's gone plays the rest.
  const swapping = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    if (lastShown.current === shown) return
    lastShown.current = shown
    if (swapping.current) {
      if (shown) swapping.current.play()
      else swapping.current.pause()
    }
    // Flipped back partway through a slide (a reopen mid-close, or a close
    // mid-open or mid-turn): the slide turns around where it is instead of
    // snapping to its end and starting over.
    // Only a slide of the panel on screen now turns: one left on a panel since
    // swapped out (another tab, a remount) is stopped, and the new one slides.
    const turning = running.current
    const onScreen = holder.current?.firstElementChild
    const ofPanel = (animation: Animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target
      return !!onScreen && !!target && onScreen.contains(target)
    }
    if (turning.length && turning.every(animation => animation.playState === 'running' && ofPanel(animation)) && !motionStill() && (shown || leaving)) {
      for (const animation of turning) {
        // Held at both ends: a turned close ends at its end, a turned open at its start (the before
        // phase, which only a backwards fill holds), and neither may show the open pose for a frame
        // before the panel is let go.
        animation.effect?.updateTiming({ fill: 'both' })
        animation.onfinish = null
        animation.reverse()
      }
      if (shown) {
        // Back open, the slide drops its pose rather than holding it.
        for (const animation of turning) animation.onfinish = () => animation.cancel()
        return
      }
      return letGoAfter(turning)
    }
    for (const animation of running.current) animation.cancel()
    running.current = []
    const panel = holder.current?.firstElementChild
    if (!(panel instanceof HTMLElement)) {
      if (!shown) setLeaving(false)
      return
    }
    const beside = options.withNext ? besideWidth(holder.current) : 0
    if (shown) {
      if (!motionStill()) running.current = slide(panel, edge, true, beside)
      return
    }
    const animations = leaving ? slide(panel, edge, false, beside) : []
    if (!animations.length) {
      setLeaving(false)
      return
    }
    running.current = animations
    return letGoAfter(animations)

    /** Lets the closing panel go once all its animations finish, or after a fallback; returns the cleanup. */
    function letGoAfter(animations: Animation[]) {
      let finished = 0
      const done = () => setLeaving(false)
      for (const animation of animations) animation.onfinish = () => ++finished === animations.length && done()
      // A slide that never finishes (a hidden window may not run it) still lets go.
      const fallback = window.setTimeout(done, PANEL_CLOSE_MS + 150)
      return () => window.clearTimeout(fallback)
    }
    // Only a flip of `shown` starts a slide; `leaving` is read as that flip set it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown])
  // The panel on screen and its width, for the next swap: the old panel is gone from the page by
  // the time the new one is drawn, so its width is kept as it changes (a drag, the window, a swap
  // still under way, so the next one starts where this one is).
  const lastPanel = useRef<Element | null>(null)
  const lastWidth = useRef(0)
  const swapShown = useRef(shown)
  const watching = useRef<{ panel: Element; observer: ResizeObserver } | null>(null)
  useLayoutEffect(() => {
    const panel = holder.current?.firstElementChild ?? null
    const flipped = swapShown.current !== shown
    swapShown.current = shown
    // Watch the panel on screen; again after StrictMode's unmount and remount, which stopped it.
    if (watching.current?.panel !== panel) {
      watching.current?.observer.disconnect()
      watching.current = null
      if (panel instanceof HTMLElement && typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(() => (lastWidth.current = panel.getBoundingClientRect().width))
        observer.observe(panel)
        watching.current = { panel, observer }
      }
    }
    if (panel === lastPanel.current) return
    const previous = lastPanel.current
    const from = occupied(lastWidth.current)
    lastPanel.current = panel
    // A swap paused on a panel since let go stops with it.
    const swapped = (swapping.current?.effect as KeyframeEffect | null)?.target
    if (swapping.current && swapped !== panel) {
      swapping.current.cancel()
      swapping.current = null
    }
    if (!(panel instanceof HTMLElement)) return
    lastWidth.current = panel.getBoundingClientRect().width
    // Only a side panel's swap while open: an open or a close slides instead (above), and a list's
    // keeper changing what it holds (Projects, the bots beside a chat) stays still.
    if (flipped || !previous || !shown || holding || edge !== 'end' || motionStill() || typeof panel.animate !== 'function') return
    const to = lastWidth.current
    // A slide or swap left on the old panel stops; the new one takes over from its width.
    for (const animation of running.current) animation.cancel()
    running.current = []
    swapping.current?.cancel()
    const animation = panel.animate(swapKeyframes(from || to, to), { duration: PANEL_SWAP_MS, easing: OPEN_EASE })
    animation.onfinish = () => {
      if (swapping.current === animation) swapping.current = null
    }
    swapping.current = animation

    /**
     * The width the old panel took from the row: all of it, unless it was still sliding open, when
     * its negative margin had only given it part of its column (the slide's eased progress of it).
     */
    function occupied(width: number) {
      // Opening: an open slide playing forward, or a close slide turned around (reverse() flips the
      // playback rate, not the timing's direction; desktop#870).
      const opening = (animation: Animation) => (animation.effect?.getComputedTiming().direction !== 'reverse') !== (animation.playbackRate < 0)
      const open = running.current.find(animation => animation.playState === 'running' && opening(animation))
      const progress = open?.effect?.getComputedTiming().progress
      return typeof progress === 'number' ? width * progress : width
    }
  })
  useLayoutEffect(
    () => () => {
      watching.current?.observer.disconnect()
      watching.current = null
    },
    []
  )
  return { holder, present: shown || holding, leaving: holding }
}
