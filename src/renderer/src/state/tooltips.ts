/**
 * The app's own tooltip, drawn for every control's `title` (desktop issue 1066).
 *
 * The operating system's tooltip ignores the theme, waits about a second, can't
 * show a key, and is drawn behind the Shared browser's page. So one card, in the
 * theme's colours, stands in for it everywhere: the controls keep their `title`
 * (still their accessible name or description) and their aria-label, and a new
 * control gets the card by having a `title`, with nothing to import.
 *
 * - With the mouse, it shows after TIP_DELAY_MS on a control, and at once on the
 *   next control for TIP_WARM_MS after one went away. While the pointer is on the
 *   control its `title` is emptied (the OS tooltip shows nothing for an empty
 *   one) and given back when the pointer leaves, unless the page changed or
 *   removed it meanwhile.
 * - With the keyboard, it shows at once on the control that takes focus. The
 *   `title` stays: the OS draws no tooltip on focus.
 * - Touch and pen get none, as before.
 * - It goes on leave, a press, Esc, the wheel, the window losing focus, or the
 *   control going away; it follows a control the page scrolls or moves.
 * - `data-tip-keys` adds key chips drawn like the Keyboard Shortcuts sheet's,
 *   one per word: `title="Stop" data-tip-keys="Esc"`.
 * - It sits above the control and moves below it at the window's top edge,
 *   and slides in from the sides. It's a `role=tooltip`, so the Shared browser's
 *   page gives way under it (state/sharedBrowser.ts, OVER_PAGE).
 */
export const TIP_DELAY_MS = 500
export const TIP_WARM_MS = 400
/** The space between the card and its control, and the least it keeps from the window's edges. */
const GAP = 6
const MARGIN = 8

/** Elements whose `title` names a frame rather than giving hover help. */
const NOT_HELP = new Set(['IFRAME', 'WEBVIEW', 'EMBED', 'OBJECT'])

type Via = 'pointer' | 'focus'

export function placeTip(
  control: { top: number; bottom: number; left: number; width: number },
  tip: { width: number; height: number },
  view: { width: number; height: number }
): { top: number; left: number; side: 'above' | 'below' } {
  const above = control.top - GAP - tip.height
  const below = control.bottom + GAP
  const fitsAbove = above >= MARGIN
  const fitsBelow = below + tip.height <= view.height - MARGIN
  const side = fitsAbove || (!fitsBelow && control.top > view.height - control.bottom) ? 'above' : 'below'
  const top = side === 'above' ? Math.max(MARGIN, above) : Math.min(below, view.height - MARGIN - tip.height)
  const centered = control.left + control.width / 2 - tip.width / 2
  const left = Math.max(MARGIN, Math.min(centered, view.width - MARGIN - tip.width))
  return { top, left, side }
}

export function installTooltips(doc: Document = document, delay = TIP_DELAY_MS, warm = TIP_WARM_MS): () => void {
  const win = doc.defaultView ?? window
  const tip = doc.createElement('div')
  tip.className = 'tooltip'
  tip.id = 'conduit-tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  doc.body.appendChild(tip)

  /** The control under the mouse whose `title` is emptied, and the words it had. */
  let held: { el: HTMLElement; text: string } | null = null
  /** The control the card is for (or will be, once the delay runs out). */
  let target: { el: HTMLElement; via: Via } | null = null
  /** A control pressed or dismissed with Esc gets no card until it's left. */
  let quieted: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let hiddenAt = -Infinity
  let describes = false
  let keyboard = false

  const helpFor = (node: EventTarget | null): HTMLElement | null => {
    if (!(node instanceof win.Element)) return null
    const el = node.closest('[title]')
    if (!(el instanceof win.HTMLElement) || NOT_HELP.has(el.tagName)) return null
    return el
  }
  const words = (el: HTMLElement) => (held?.el === el ? held.text : el.getAttribute('title') ?? '').trim()

  const watch = new win.MutationObserver(records => {
    for (const record of records) {
      const el = record.target as HTMLElement
      if (record.attributeName === 'title' && held?.el === el) {
        const now = el.getAttribute('title')
        // Removed or emptied by the page (our own writes are taken with takeRecords): the control has no help any
        // more, so there's nothing to show or give back.
        if (!now) {
          held = null
          if (target?.el === el) hide()
          continue
        }
        // Changed: these are its words now; empty it again.
        held.text = now
        setTitle(el, '')
      }
      if (target?.el === el && !tip.hidden) draw()
    }
  })
  const observe = () => {
    watch.disconnect()
    for (const el of new Set([held?.el, target?.el])) if (el) watch.observe(el, { attributes: true, attributeFilter: ['title', 'data-tip-keys'] })
  }
  const setTitle = (el: HTMLElement, value: string) => {
    // Our own write isn't news to the observer.
    el.setAttribute('title', value)
    watch.takeRecords()
  }

  const hold = (el: HTMLElement) => {
    if (held?.el === el) return
    release()
    const text = el.getAttribute('title') ?? ''
    if (!text.trim()) return
    held = { el, text }
    setTitle(el, '')
    observe()
  }
  const release = () => {
    if (!held) return
    const { el, text } = held
    held = null
    if (el.getAttribute('title') === '') setTitle(el, text)
    observe()
  }

  const draw = () => {
    if (!target) return
    const { el } = target
    const text = words(el)
    if (!text) return hide()
    const keys = (el.dataset.tipKeys ?? '').split(/\s+/).filter(Boolean)
    const label = doc.createElement('span')
    label.textContent = text
    tip.replaceChildren(label, ...keys.map(key => Object.assign(doc.createElement('kbd'), { textContent: key })))
    tip.hidden = false
    place()
  }
  const place = () => {
    if (!target) return
    const r = target.el.getBoundingClientRect()
    const { top, left, side } = placeTip(r, { width: tip.offsetWidth, height: tip.offsetHeight }, { width: win.innerWidth, height: win.innerHeight })
    tip.style.top = `${Math.round(top)}px`
    tip.style.left = `${Math.round(left)}px`
    tip.dataset.side = side
  }
  // While it shows, it follows its control, and goes with it.
  const follow = () => {
    frame = win.requestAnimationFrame(follow)
    if (!target) return
    if (!target.el.isConnected || !target.el.getClientRects().length) return hide()
    place()
  }

  const show = (el: HTMLElement, via: Via) => {
    clearTimeout(timer)
    // A control gone during the delay gets no card, not even for a frame at the corner.
    if (!el.isConnected) return
    if (target?.el !== el) unlink()
    target = { el, via }
    observe()
    draw()
    if (tip.hidden) return
    // The card describes the control while its `title` is emptied under the mouse.
    if (via === 'pointer' && !el.hasAttribute('aria-describedby')) {
      el.setAttribute('aria-describedby', tip.id)
      describes = true
    }
    win.cancelAnimationFrame(frame)
    frame = win.requestAnimationFrame(follow)
  }
  const unlink = () => {
    if (describes && target?.el.getAttribute('aria-describedby') === tip.id) target.el.removeAttribute('aria-describedby')
    describes = false
  }
  function hide() {
    clearTimeout(timer)
    win.cancelAnimationFrame(frame)
    if (!tip.hidden) hiddenAt = Date.now()
    unlink()
    tip.hidden = true
    target = null
    observe()
  }

  const onOver = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    const el = helpFor(e.target)
    if (el === held?.el) return
    if (quieted && el !== quieted) quieted = null
    if (target?.via === 'pointer') hide()
    release()
    if (!el || el === quieted) return
    hold(el)
    if (!held) return
    const wait = Date.now() - hiddenAt < warm ? 0 : delay
    clearTimeout(timer)
    if (wait === 0) show(el, 'pointer')
    else timer = setTimeout(() => held?.el === el && show(el, 'pointer'), wait)
  }
  const onOut = (e: PointerEvent) => {
    // Out of the window altogether.
    if (e.relatedTarget === null && e.pointerType === 'mouse') {
      if (target?.via === 'pointer') hide()
      clearTimeout(timer)
      release()
      quieted = null
    }
  }
  const onDown = (e: PointerEvent) => {
    keyboard = false
    // Only the control pressed stays quiet, not one a keyboard tooltip was showing for.
    quieted = helpFor(e.target)
    hide()
    // A press isn't moving on to the next control: that one waits as usual.
    hiddenAt = -Infinity
  }
  const onKey = (e: KeyboardEvent) => {
    keyboard = true
    if (e.key === 'Escape' && target) {
      quieted = target.el
      hide()
      hiddenAt = -Infinity
    }
  }
  const onFocus = (e: FocusEvent) => {
    if (!keyboard) return
    const el = helpFor(e.target)
    if (!el || el === quieted || !words(el)) return
    show(el, 'focus')
  }
  const onBlur = (e: FocusEvent) => {
    if (target?.via === 'focus' && target.el.contains(e.target as Node)) hide()
    if (quieted && quieted.contains(e.target as Node)) quieted = null
  }
  const onAway = () => {
    hide()
  }

  doc.addEventListener('pointerover', onOver, true)
  doc.addEventListener('pointerout', onOut, true)
  doc.addEventListener('pointerdown', onDown, true)
  doc.addEventListener('keydown', onKey, true)
  doc.addEventListener('focusin', onFocus, true)
  doc.addEventListener('focusout', onBlur, true)
  doc.addEventListener('wheel', onAway, { capture: true, passive: true })
  win.addEventListener('blur', onAway)
  win.addEventListener('resize', onAway)
  return () => {
    hide()
    release()
    watch.disconnect()
    doc.removeEventListener('pointerover', onOver, true)
    doc.removeEventListener('pointerout', onOut, true)
    doc.removeEventListener('pointerdown', onDown, true)
    doc.removeEventListener('keydown', onKey, true)
    doc.removeEventListener('focusin', onFocus, true)
    doc.removeEventListener('focusout', onBlur, true)
    doc.removeEventListener('wheel', onAway, true)
    win.removeEventListener('blur', onAway)
    win.removeEventListener('resize', onAway)
    tip.remove()
  }
}
