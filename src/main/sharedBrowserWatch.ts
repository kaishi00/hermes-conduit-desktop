/**
 * The bot's pointer and its marks, drawn in the page it's using, so the user
 * watching sees where the bot is, what it's about to press, and what it's
 * pointing at (Eric, 2026-11-29: "the bot can highlight").
 *
 * `watchInPage` is put into the page as source, with the engine
 * (src/vendor/hermes-preview-act), so it names nothing it isn't handed: no
 * import, no constant of this module. Everything it draws is in a closed
 * shadow root in the top layer, takes no pointer input (a click goes through
 * it to the page, and the engine's what's-under-this-point test never sees
 * it), and is built without markup text or style text, which a page's own
 * rules (its content security policy, trusted types) would refuse.
 *
 * Marks are tied to elements, not places: they follow their element as the
 * page scrolls and go when it goes, so a new page starts clean.
 */

/** What the driver asks the page to draw. */
export type WatchStage =
  /** The pointer goes to the action's target, with a ring around it. */
  | 'aim'
  /** The press landed: the ring pulses. */
  | 'strike'
  /** The action is over: the ring goes. */
  | 'sweep'
  /** A lasting outline on the target, with a short caption. */
  | 'pin'
  /** A lasting outline on everything on screen that can be used, each named by its ref. */
  | 'hold'
  /** A brief run of outlines across what's on screen. */
  | 'strobe'
  /** The target's mark comes down, or with no target, every mark. */
  | 'unpin'
  /** The bot stopped, or the user took over: the pointer and the ring fade. */
  | 'rest'
  /** Everything comes down. */
  | 'clear'

/** What the engine keeps between actions that the marks are drawn from. */
export interface WatchHolder {
  aimed?: Element | null
  field?: Element[]
  book?: { el: Element; ref: string }[]
}

export function watchInPage(doc: Document, holder: WatchHolder, stage: string, text?: string, who?: string): void {
  const win = doc.defaultView
  const top = doc.documentElement
  if (!win || !top) return
  // On the page, a control inside an open shadow root included: the hands reach those (desktop#1617).
  const onPage = (node: Node | null | undefined): boolean =>
    !!node && (doc.contains(node) || (node.isConnected && node.getRootNode({ composed: true }) === doc))

  interface Mark {
    el: Element
    box: HTMLElement
    tag: HTMLElement | null
    kind: 'pin' | 'held' | 'flash'
    from: number
    until: number
  }
  interface Drawn {
    host: HTMLElement
    layer: HTMLElement
    cursor: HTMLElement
    name: HTMLElement
    ring: HTMLElement
    ringOn: Element | null
    marks: Mark[]
    frame: number
    idle: number
  }
  const kept = win as unknown as { __conduitWatch?: Drawn }

  const css =
    ':host{all:initial}' +
    '.layer{position:fixed;inset:0;overflow:hidden;pointer-events:none;font:600 11px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif}' +
    '.box,.ring{position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid #e0a030;opacity:0;transition:opacity .18s ease}' +
    '.box{border-radius:6px;box-shadow:0 0 0 1px rgba(20,16,8,.6),inset 0 0 0 1px rgba(20,16,8,.35)}' +
    '.box.held{border-style:dashed;border-width:1.5px}' +
    '.box.flash{border-color:#f3c66a}' +
    '.ring{border-radius:8px;box-shadow:0 0 0 1px rgba(20,16,8,.6),0 0 0 5px rgba(224,160,48,.28)}' +
    '.on{opacity:1}' +
    '.ring.hit{animation:hit .34s ease-out}' +
    '@keyframes hit{0%{box-shadow:0 0 0 1px rgba(20,16,8,.6),0 0 0 0 rgba(224,160,48,.75)}100%{box-shadow:0 0 0 1px rgba(20,16,8,.6),0 0 0 16px rgba(224,160,48,0)}}' +
    '.tag,.who{position:absolute;max-width:240px;padding:2px 7px;border-radius:6px;background:#e0a030;color:#1b1407;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 0 0 1px rgba(20,16,8,.6)}' +
    '.tag{left:-2px;bottom:100%;margin-bottom:3px}' +
    '.tag.under{bottom:auto;top:100%;margin:3px 0 0}' +
    '.cursor{position:absolute;left:0;top:0;opacity:0;transition:transform .2s cubic-bezier(.2,.7,.2,1),opacity .25s ease;will-change:transform}' +
    '.cursor.on{opacity:1}' +
    '.cursor svg{display:block;width:22px;height:22px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}' +
    '.who{left:15px;top:19px;border-radius:9px}' +
    '@media (prefers-reduced-motion:reduce){.box,.ring,.cursor{transition:none}.ring.hit{animation:none}}'

  const make = (className: string, into: Node): HTMLElement => {
    const el = doc.createElement('div')
    el.className = className
    into.appendChild(el)
    return el
  }

  const build = (): Drawn => {
    const host = doc.createElement('conduit-watch')
    host.setAttribute('aria-hidden', 'true')
    host.setAttribute('popover', 'manual')
    const fixed: [string, string][] = [
      ['all', 'initial'],
      ['position', 'fixed'],
      ['inset', '0'],
      ['width', '100vw'],
      ['height', '100vh'],
      ['margin', '0'],
      ['padding', '0'],
      ['border', '0'],
      ['background', 'transparent'],
      ['overflow', 'visible'],
      ['pointer-events', 'none'],
      ['z-index', '2147483647']
    ]
    for (const [property, value] of fixed) host.style.setProperty(property, value, 'important')
    const root = host.attachShadow({ mode: 'closed' })
    try {
      const sheet = new win.CSSStyleSheet()
      sheet.replaceSync(css)
      root.adoptedStyleSheets = [sheet]
    } catch {
      // No constructed sheets here: the marks draw unstyled rather than not at all.
    }
    const layer = make('layer', root)
    const ring = make('ring', layer)
    const cursor = make('cursor', layer)
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 22 22')
    const arrow = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
    arrow.setAttribute('d', 'M3 2v16.5l4.6-4.1 3 6.6 2.6-1.2-3-6.5h6.1z')
    arrow.setAttribute('fill', '#e0a030')
    arrow.setAttribute('stroke', '#1b1407')
    arrow.setAttribute('stroke-width', '1.3')
    arrow.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(arrow)
    cursor.appendChild(svg)
    const name = make('who', cursor)
    return { host, layer, cursor, name, ring, ringOn: null, marks: [], frame: 0, idle: 0 }
  }

  if (!kept.__conduitWatch) {
    if (stage === 'rest' || stage === 'clear' || stage === 'unpin' || stage === 'sweep') return
    kept.__conduitWatch = build()
  }
  const drawn = kept.__conduitWatch

  /** In the page and on top of whatever the page opened since (a dialog, a menu in the top layer). */
  const raise = () => {
    if (!drawn.host.isConnected) top.appendChild(drawn.host)
    const layered = drawn.host as HTMLElement & { showPopover?: () => void; hidePopover?: () => void }
    try {
      if (drawn.host.matches(':popover-open')) layered.hidePopover?.()
      layered.showPopover?.()
    } catch {
      // No top layer here: it draws at the highest z-index instead.
    }
  }

  const place = (box: HTMLElement, rect: DOMRect, grow: number) => {
    box.style.transform = 'translate(' + Math.round(rect.left - grow) + 'px,' + Math.round(rect.top - grow) + 'px)'
    box.style.width = Math.round(rect.width + grow * 2) + 'px'
    box.style.height = Math.round(rect.height + grow * 2) + 'px'
  }

  const drop = (mark: Mark) => {
    mark.box.remove()
  }

  const tick = () => {
    drawn.frame = 0
    const now = Date.now()
    const live: Mark[] = []
    for (const mark of drawn.marks) {
      if (!onPage(mark.el) || (mark.until && now >= mark.until)) {
        drop(mark)
        continue
      }
      const rect = mark.el.getBoundingClientRect()
      const seen = rect.width > 0 && rect.height > 0 && now >= mark.from
      place(mark.box, rect, 2)
      mark.box.classList.toggle('on', seen)
      if (mark.tag) mark.tag.classList.toggle('under', rect.top < 24)
      live.push(mark)
    }
    drawn.marks = live
    if (drawn.ringOn) {
      if (onPage(drawn.ringOn)) place(drawn.ring, drawn.ringOn.getBoundingClientRect(), 4)
      else {
        drawn.ringOn = null
        drawn.ring.classList.remove('on')
      }
    }
    if (drawn.marks.length || drawn.ringOn) drawn.frame = win.requestAnimationFrame(tick)
  }
  const run = () => {
    if (!drawn.frame) drawn.frame = win.requestAnimationFrame(tick)
  }

  const add = (el: Element, kind: Mark['kind'], caption: string, from: number, until: number) => {
    const box = make('box ' + kind, drawn.layer)
    let tag: HTMLElement | null = null
    if (caption) {
      tag = make('tag', box)
      tag.textContent = caption.length > 40 ? caption.slice(0, 39) + '…' : caption
    }
    drawn.marks.push({ el, box, tag, kind, from, until })
  }

  const take = (keep: (mark: Mark) => boolean) => {
    const live: Mark[] = []
    for (const mark of drawn.marks) {
      if (keep(mark)) live.push(mark)
      else drop(mark)
    }
    drawn.marks = live
  }

  const rest = () => {
    win.clearTimeout(drawn.idle)
    drawn.idle = 0
    drawn.ringOn = null
    drawn.ring.classList.remove('on', 'hit')
    drawn.cursor.classList.remove('on')
  }

  /** The pointer fades once the bot has done nothing for a while: it isn't left sitting on the page. */
  const restLater = (ms: number) => {
    win.clearTimeout(drawn.idle)
    drawn.idle = win.setTimeout(rest, ms)
  }

  const aimed = holder.aimed && onPage(holder.aimed) ? holder.aimed : null

  if (stage === 'aim') {
    if (!aimed) return
    raise()
    const rect = aimed.getBoundingClientRect()
    drawn.name.textContent = who || ''
    drawn.name.style.display = who ? '' : 'none'
    drawn.cursor.style.transform = 'translate(' + Math.round(rect.left + rect.width / 2 - 3) + 'px,' + Math.round(rect.top + rect.height / 2 - 2) + 'px)'
    drawn.cursor.classList.add('on')
    drawn.ringOn = aimed
    place(drawn.ring, rect, 4)
    drawn.ring.classList.remove('hit')
    drawn.ring.classList.add('on')
    restLater(8000)
    run()
    return
  }

  if (stage === 'strike') {
    drawn.ring.classList.remove('hit')
    // Read back so the pulse starts again on a second press of the same target.
    void drawn.ring.offsetWidth
    drawn.ring.classList.add('hit')
    restLater(8000)
    return
  }

  if (stage === 'sweep') {
    drawn.ringOn = null
    drawn.ring.classList.remove('on', 'hit')
    restLater(6000)
    return
  }

  if (stage === 'pin') {
    if (!aimed) return
    raise()
    take(mark => mark.el !== aimed || mark.kind === 'flash')
    add(aimed, 'pin', text || '', 0, 0)
    run()
    return
  }

  if (stage === 'hold' || stage === 'strobe') {
    raise()
    const refs = new Map<Element, string>()
    for (const bound of holder.book || []) refs.set(bound.el, bound.ref)
    const field = (holder.field || []).filter(el => onPage(el))
    if (stage === 'hold') {
      take(mark => mark.kind === 'pin')
      const pinned = new Set(drawn.marks.map(mark => mark.el))
      for (const el of field) if (!pinned.has(el)) add(el, 'held', refs.get(el) || '', 0, 0)
    } else {
      take(mark => mark.kind !== 'flash')
      const now = Date.now()
      const some = field.slice(0, 80)
      // One short pass down the page, a few at a time, each gone a moment later.
      some.forEach((el, at) => add(el, 'flash', '', now + at * 18, now + at * 18 + 420))
    }
    run()
    return
  }

  if (stage === 'unpin') {
    take(mark => (aimed ? mark.el !== aimed : mark.kind === 'flash'))
    return
  }

  if (stage === 'rest') {
    rest()
    return
  }

  if (stage === 'clear') {
    rest()
    take(() => false)
    if (drawn.frame) win.cancelAnimationFrame(drawn.frame)
    drawn.frame = 0
    drawn.host.remove()
    kept.__conduitWatch = undefined
  }
}
