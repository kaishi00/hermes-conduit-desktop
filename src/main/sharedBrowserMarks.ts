/**
 * The user's marks on a page of the shared browser (Eric, 2026-11-29: "was
 * there supposed to be some kind of annotation tool for the user?"). The bot
 * can point things out to the user (sharedBrowserWatch.ts); with Mark on, the
 * user points back: a click pins a number on what it lands on, a second click
 * takes it off, and the marks go to the bot with the user's next message, so
 * "is 1 cheaper than 2?" means something. The page's right-click menu has a
 * way in too, Mark This, which turns Mark on with what was right-clicked as
 * its first mark (Eric, 2026-11-30: "i can't even figure out how to mark
 * something").
 *
 * `markInPage` is put into the page as source, so it names nothing it isn't
 * handed: no import, no constant of this module. While Mark is on a shield in
 * the top layer takes the pointer, so nothing the user clicks is pressed, in
 * a frame either. Everything is drawn in a closed shadow root, built without
 * markup text or style text, which a page's own rules would refuse. The marks
 * are in blue, the bot's in amber.
 *
 * What the page says of its marks is the page's word: `marksFrom` takes only
 * what a mark can be.
 */

/** The most marks one page holds: one digit each, and a message that stays readable. */
export const MAX_MARKS = 9
/** The most of a marked thing's words that go to the bot. */
export const MARK_TEXT_CHARS = 200
const MARK_WHAT_CHARS = 120
const MARK_SELECTOR_CHARS = 300
const MARK_ADDRESS_CHARS = 500

/** One mark, as the bot hears of it. */
export interface PageMark {
  /** Its number on the page, which the user's message uses. */
  n: number
  /** What it is, in a few words: `button "Buy now"`. */
  what: string
  /** Its words on the page. */
  text: string
  /** A CSS selector that finds it, for the bot's `drive_preview`. */
  selector: string
  /** Where it leads, for a link or something in one. */
  link?: string
  /** The picture's address, for a picture. */
  image?: string
}

export interface PageMarks {
  /** Mark is on: the next click pins a mark. */
  on: boolean
  marks: PageMark[]
}

/**
 * What the page is told: turn Mark on or off, turn it on with a mark on what is at a point, say its marks,
 * take one off, take them all off, or take everything down.
 */
export type MarkCommand = 'on' | 'off' | 'at' | 'read' | 'remove' | 'clear' | 'end'

export function markInPage(doc: Document, command: string, arg: number | null, most: number, chars: number, at?: number[] | null): { on: boolean; marks: unknown[] } {
  const win = doc.defaultView
  const top = doc.documentElement
  if (!win || !top) return { on: false, marks: [] }

  interface Mark {
    n: number
    el: Element
    box: HTMLElement
  }
  interface Drawn {
    host: HTMLElement
    layer: HTMLElement
    shield: HTMLElement
    hover: HTMLElement
    over: Element | null
    marks: Mark[]
    on: boolean
    frame: number
    keys: ((event: KeyboardEvent) => void) | null
  }
  const kept = win as unknown as { __conduitMarks?: Drawn }

  const css =
    ':host{all:initial}' +
    '.layer{position:fixed;inset:0;overflow:hidden;pointer-events:none;font:700 12px/1 system-ui,-apple-system,"Segoe UI",sans-serif}' +
    '.shield{position:absolute;inset:0;pointer-events:none}' +
    '.shield.on{pointer-events:auto;cursor:crosshair}' +
    '.box{position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid #2f7cf6;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.75),inset 0 0 0 1px rgba(255,255,255,.4)}' +
    '.hover{display:none;border-style:dashed;background:rgba(47,124,246,.1)}' +
    '.hover.on{display:block}' +
    '.num{position:absolute;left:-11px;top:-11px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#2f7cf6;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px #fff,0 1px 3px rgba(0,0,0,.45)}' +
    '.num.right{left:auto;right:-11px}' +
    '.num.below{top:auto;bottom:-11px}' +
    '.num.side{left:-26px;top:50%;margin-top:-10px}' +
    '.num.side.right{left:auto;right:-26px}'

  const make = (className: string, into: Node): HTMLElement => {
    const el = doc.createElement('div')
    el.className = className
    into.appendChild(el)
    return el
  }

  const build = (): Drawn => {
    const host = doc.createElement('conduit-marks')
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
      ['z-index', '2147483646']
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
    const shield = make('shield', layer)
    const hover = make('box hover', layer)
    return { host, layer, shield, hover, over: null, marks: [], on: false, frame: 0, keys: null }
  }

  if (!kept.__conduitMarks) {
    if (command !== 'on' && command !== 'at') return { on: false, marks: [] }
    kept.__conduitMarks = build()
  }
  const drawn = kept.__conduitMarks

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

  const place = (box: HTMLElement, rect: DOMRect) => {
    box.style.transform = 'translate(' + Math.round(rect.left - 2) + 'px,' + Math.round(rect.top - 2) + 'px)'
    box.style.width = Math.round(rect.width + 4) + 'px'
    box.style.height = Math.round(rect.height + 4) + 'px'
  }

  const tick = () => {
    drawn.frame = 0
    const live: Mark[] = []
    for (const mark of drawn.marks) {
      if (!doc.contains(mark.el)) {
        mark.box.remove()
        continue
      }
      const rect = mark.el.getBoundingClientRect()
      place(mark.box, rect)
      mark.box.style.display = rect.width > 0 && rect.height > 0 ? '' : 'none'
      // A number sits on a large thing's corner and beside a small one (a price, a button), whose words it
      // would cover; one that would sit past the page's edge goes to the outline's other side.
      const side = rect.height < 44
      const num = mark.box.firstElementChild
      num?.classList.toggle('side', side)
      num?.classList.toggle('right', rect.left < (side ? 28 : 12))
      num?.classList.toggle('below', !side && rect.top < 12)
      live.push(mark)
    }
    drawn.marks = live
    if (drawn.over && doc.contains(drawn.over)) place(drawn.hover, drawn.over.getBoundingClientRect())
    else drawn.hover.classList.remove('on')
    if (drawn.marks.length || drawn.on) drawn.frame = win.requestAnimationFrame(tick)
  }
  const run = () => {
    if (!drawn.frame) drawn.frame = win.requestAnimationFrame(tick)
  }

  /** What is in the page at a point, under the shield. */
  const under = (x: number, y: number): Element | null => {
    for (const el of doc.elementsFromPoint(x, y)) if (el !== drawn.host) return el
    return null
  }

  /** The thing a click on `el` means: the link or the button it is part of, the whole drawing for a piece of one, a picture as itself. */
  const thing = (el: Element | null): Element | null => {
    if (!el || el === top || el === doc.body) return null
    const drawing = el.closest('svg')
    const from = drawing || el
    if (/^(IMG|VIDEO|CANVAS|PICTURE|IFRAME)$/.test(from.tagName)) return from
    return from.closest('a[href],button,summary,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"]') || from
  }

  const squeeze = (words: string | null | undefined, limit: number): string => {
    const one = (words || '').replace(/\s+/g, ' ').trim()
    return one.length > limit ? one.slice(0, limit - 1) + '…' : one
  }

  const KINDS: Record<string, string> = {
    A: 'link',
    IMG: 'picture',
    PICTURE: 'picture',
    VIDEO: 'video',
    CANVAS: 'drawing',
    svg: 'drawing',
    SVG: 'drawing',
    IFRAME: 'frame',
    INPUT: 'field',
    TEXTAREA: 'field',
    SELECT: 'list',
    H1: 'heading',
    H2: 'heading',
    H3: 'heading',
    H4: 'heading',
    H5: 'heading',
    H6: 'heading',
    P: 'paragraph',
    LI: 'list item',
    TD: 'table cell',
    TH: 'table heading',
    TR: 'table row',
    BUTTON: 'button',
    SUMMARY: 'button',
    LABEL: 'label'
  }
  const field = (el: Element) => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)

  /** A mark's words: what a field holds is the user's own and stays in the page. */
  const wordsOf = (el: Element, limit: number): string => (field(el) ? '' : squeeze((el as HTMLElement).innerText || el.textContent, limit))

  const whatOf = (el: Element): string => {
    // A tag with no everyday name is a section when it holds other things and text when it holds words alone.
    const kind = el.getAttribute('role') || KINDS[el.tagName] || (el.children.length ? 'section' : 'text')
    const label = squeeze(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('placeholder') || wordsOf(el, 60), 60)
    return label ? kind + ' "' + label + '"' : kind
  }

  /** A selector that finds this element and no other, or none. */
  const selectorOf = (el: Element): string => {
    const escape = (name: string) => (win.CSS && win.CSS.escape ? win.CSS.escape(name) : name.replace(/[^\w-]/g, '\\$&'))
    const only = (selector: string) => {
      try {
        const found = doc.querySelectorAll(selector)
        return found.length === 1 && found[0] === el
      } catch {
        return false
      }
    }
    const steps: string[] = []
    for (let at: Element | null = el; at && at !== top && (at !== doc.body || at === el); at = at.parentElement) {
      if (at.id && doc.querySelectorAll('#' + escape(at.id)).length === 1) {
        steps.unshift('#' + escape(at.id))
        break
      }
      const tag = at.tagName.toLowerCase()
      let nth = 1
      let alike = 1
      for (let before = at.previousElementSibling; before; before = before.previousElementSibling) if (before.tagName === at.tagName) nth++
      for (let after = at.nextElementSibling; after; after = after.nextElementSibling) if (after.tagName === at.tagName) alike++
      // The only one of its kind among its siblings needs no count.
      steps.unshift(escape(tag) + (nth + alike > 2 ? ':nth-of-type(' + nth + ')' : ''))
    }
    const selector = steps.join(' > ')
    return only(selector) ? selector : ''
  }

  const web = (address: string | null | undefined): string => (address && /^https?:\/\//i.test(address) ? address : '')

  const describe = (mark: Mark) => {
    const el = mark.el
    const link = el.closest('a[href]') as HTMLAnchorElement | null
    const picture = (el.tagName === 'IMG' ? el : el.tagName === 'PICTURE' || el.tagName === 'A' ? el.querySelector('img') : null) as HTMLImageElement | null
    return {
      n: mark.n,
      what: whatOf(el),
      text: wordsOf(el, chars),
      selector: selectorOf(el),
      link: web(link && link.href),
      image: web(picture && (picture.currentSrc || picture.src))
    }
  }

  const drop = (keep: (mark: Mark) => boolean) => {
    const live: Mark[] = []
    for (const mark of drawn.marks) {
      if (keep(mark)) live.push(mark)
      else mark.box.remove()
    }
    drawn.marks = live
  }

  const toggle = (el: Element) => {
    if (drawn.marks.some(mark => mark.el === el)) return drop(mark => mark.el !== el)
    if (drawn.marks.length >= most) return
    // The lowest number free, so a mark taken off gives its number back.
    let n = 1
    while (drawn.marks.some(mark => mark.n === n)) n++
    const box = make('box', drawn.layer)
    make('num', box).textContent = String(n)
    drawn.marks.push({ n, el, box })
    drawn.marks.sort((a, b) => a.n - b.n)
  }

  const off = () => {
    drawn.on = false
    drawn.over = null
    drawn.shield.classList.remove('on')
    drawn.hover.classList.remove('on')
    if (drawn.keys) win.removeEventListener('keydown', drawn.keys, true)
    drawn.keys = null
  }

  const on = () => {
    raise()
    if (drawn.on) return
    drawn.on = true
    drawn.shield.classList.add('on')
    if (!drawn.shield.dataset.wired) {
      drawn.shield.dataset.wired = '1'
      const quiet = (event: Event) => {
        event.preventDefault()
        event.stopPropagation()
      }
      drawn.shield.addEventListener('mousemove', event => {
        drawn.over = thing(under(event.clientX, event.clientY))
        drawn.hover.classList.toggle('on', !!drawn.over)
      })
      drawn.shield.addEventListener('mouseleave', () => {
        drawn.over = null
        drawn.hover.classList.remove('on')
      })
      drawn.shield.addEventListener('click', event => {
        quiet(event)
        const el = thing(under(event.clientX, event.clientY))
        if (el) toggle(el)
      })
      for (const name of ['mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu', 'pointerdown', 'pointerup']) drawn.shield.addEventListener(name, quiet)
      // The wheel still scrolls what is under the pointer, which the shield is in front of.
      drawn.shield.addEventListener(
        'wheel',
        event => {
          for (let el = under(event.clientX, event.clientY); el && el !== top && el !== doc.body; el = el.parentElement) {
            const flow = win.getComputedStyle(el).overflowY
            if ((flow === 'auto' || flow === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
              el.scrollTop += event.deltaY
              el.scrollLeft += event.deltaX
              event.preventDefault()
              return
            }
          }
        },
        { passive: false }
      )
    }
    drawn.keys = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      off()
    }
    win.addEventListener('keydown', drawn.keys, true)
  }

  if (command === 'on') on()
  else if (command === 'at') {
    on()
    // What was right-clicked is marked, and stays marked if it was: Mark This never takes a mark off.
    const el = at && at.length === 2 ? thing(under(at[0], at[1])) : null
    if (el && !drawn.marks.some(mark => mark.el === el)) toggle(el)
  } else if (command === 'off') off()
  else if (command === 'remove') drop(mark => mark.n !== arg)
  else if (command === 'clear') drop(() => false)
  else if (command === 'end') {
    off()
    drop(() => false)
    if (drawn.frame) win.cancelAnimationFrame(drawn.frame)
    drawn.host.remove()
    kept.__conduitMarks = undefined
    return { on: false, marks: [] }
  }
  drop(mark => doc.contains(mark.el))
  run()
  return { on: drawn.on, marks: drawn.marks.map(describe) }
}

let source: string | null = null

/** The page script for one command: it answers with the page's marks as they are after it. `at` is the point of an `at`, in the page's own pixels. */
export function marksScript(command: MarkCommand, n?: number, at?: { x: number; y: number }): string {
  source ??= markInPage.toString()
  const point = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? `, [${Math.round(at.x)}, ${Math.round(at.y)}]` : ''
  return `(${source})(document, ${JSON.stringify(command)}, ${JSON.stringify(typeof n === 'number' ? n : null)}, ${MAX_MARKS}, ${MARK_TEXT_CHARS}${point})`
}

const words = (value: unknown, limit: number): string =>
  typeof value === 'string'
    ? value
        // A mark is one line of the turn's context: nothing in it ends that line.
        .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
        .trim()
        .slice(0, limit)
    : ''

const address = (value: unknown): string | undefined => {
  const text = words(value, MARK_ADDRESS_CHARS + 1)
  return /^https?:\/\/\S+$/i.test(text) && text.length <= MARK_ADDRESS_CHARS ? text : undefined
}

/** What a page said of its marks, kept to what a mark can be: the page's word is never taken whole. */
export function marksFrom(value: unknown): PageMarks {
  const said = value && typeof value === 'object' ? (value as { on?: unknown; marks?: unknown }) : {}
  const marks: PageMark[] = []
  const seen = new Set<number>()
  for (const entry of Array.isArray(said.marks) ? said.marks.slice(0, MAX_MARKS * 2) : []) {
    if (!entry || typeof entry !== 'object' || marks.length >= MAX_MARKS) continue
    const mark = entry as Record<string, unknown>
    const n = mark.n
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_MARKS || seen.has(n)) continue
    seen.add(n)
    const link = address(mark.link)
    const image = address(mark.image)
    marks.push({
      n,
      what: words(mark.what, MARK_WHAT_CHARS) || 'something on the page',
      text: words(mark.text, MARK_TEXT_CHARS),
      selector: words(mark.selector, MARK_SELECTOR_CHARS + 1).length > MARK_SELECTOR_CHARS ? '' : words(mark.selector, MARK_SELECTOR_CHARS),
      ...(link ? { link } : {}),
      ...(image ? { image } : {})
    })
  }
  marks.sort((a, b) => a.n - b.n)
  return { on: said.on === true, marks }
}

/** A mark as its chip says it: the thing's own words, or what it is. */
export function markLabel(mark: Pick<PageMark, 'what' | 'text'>): string {
  const quoted = /"(.+)"$/.exec(mark.what)?.[1]
  // By character, so a chip never ends on half of one.
  return [...(quoted || mark.text || mark.what)].slice(0, 40).join('')
}

/** The bot is told this for an action it asks for while the user is marking the page. */
export const MARKING_NOTE =
  'The user is marking things on this page for you right now, so nothing was pressed. Their next message says what they marked: wait for it, and tell them you are waiting if they asked you to go on.'
