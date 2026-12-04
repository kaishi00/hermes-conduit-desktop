/** The most SVG source a reply may draw, in bytes; a larger block stays code (issue 1169). */
export const SVG_MAX_BYTES = 200 * 1024

/**
 * The most element instances a picture's `<use>` elements may add, over the document's own
 * elements. Measured in Electron 44.10.1, nesting `<use>` ten per level in an <img>: 4 levels
 * (0.9 KB, 46,861 added instances) drew in 0.2 s; 5 levels (1.1 KB, 469,071) took 2.4 s; 6 levels
 * (1.2 KB, 4.7 million) took 26.8 s with the window unresponsive; 9 levels (1.8 KB, 4.7 billion)
 * never answered. The freezing samples exceed the cap by 47x, 470x and 470,000x or more, while
 * an ordinary diagram that reuses an icon or a marker a few dozen times adds a few hundred.
 */
export const SVG_MAX_USE_INSTANCES = 10_000

const SVG_NS = 'http://www.w3.org/2000/svg'
const WS = /\s/

function skipSpace(s: string, i: number): number {
  while (i < s.length && WS.test(s[i])) i++
  return i
}

/** The index just past the `>` that ends the markup starting at `from`, skipping quoted values and a DOCTYPE's `[...]`; -1 where it never ends. One pass, no backtracking. */
function markupEnd(s: string, from: number): number {
  let quote = ''
  let depth = 0
  for (let i = from; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '[') depth++
    else if (c === ']') depth = Math.max(0, depth - 1)
    else if (c === '>' && depth === 0) return i + 1
  }
  return -1
}

/** Where the root `<svg` tag starts and ends, after an optional XML declaration, processing instructions, comments and a DOCTYPE; null where the source does not open with an svg element. */
function rootTag(s: string): { start: number; end: number } | null {
  let i = skipSpace(s, 0)
  for (;;) {
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4)
      if (end < 0) return null
      i = skipSpace(s, end + 3)
    } else if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i + 2)
      if (end < 0) return null
      i = skipSpace(s, end + 2)
    } else if (s.startsWith('<!', i)) {
      const end = markupEnd(s, i + 2)
      if (end < 0) return null
      i = skipSpace(s, end)
    } else break
  }
  if (s.slice(i, i + 4).toLowerCase() !== '<svg' || !/[\s/>]/.test(s[i + 4] ?? '')) return null
  const end = markupEnd(s, i + 4)
  return end < 0 ? null : { start: i, end }
}

/** Whether the source ends with `</svg>`, ignoring trailing space and comments. */
function endsWithSvg(s: string): boolean {
  let end = s.length
  for (;;) {
    while (end > 0 && WS.test(s[end - 1])) end--
    if (s.startsWith('-->', end - 3)) {
      const open = s.lastIndexOf('<!--', end - 3)
      if (open < 0) return false
      end = open
    } else break
  }
  const open = s.lastIndexOf('</', end)
  return open >= 0 && /^<\/svg\s*>$/i.test(s.slice(open, end))
}

/** Whether the root start tag already declares a namespace: its attributes are read one by one, so a quoted value cannot pass for one. */
function declaresNamespace(tag: string): boolean {
  let i = 4
  while (i < tag.length) {
    i = skipSpace(tag, i)
    let j = i
    while (j < tag.length && !WS.test(tag[j]) && tag[j] !== '=' && tag[j] !== '>' && tag[j] !== '/') j++
    if (tag.slice(i, j).toLowerCase() === 'xmlns') return true
    j = skipSpace(tag, j)
    if (tag[j] === '=') {
      j = skipSpace(tag, j + 1)
      const q = tag[j]
      if (q === '"' || q === "'") {
        const close = tag.indexOf(q, j + 1)
        j = close < 0 ? tag.length : close + 1
      } else while (j < tag.length && !WS.test(tag[j]) && tag[j] !== '>') j++
    }
    i = j > i ? j : i + 1
  }
  return false
}

/**
 * The root span of an SVG's source where it has the shape of a picture: small (in bytes,
 * checked first), and one complete root `<svg>...</svg>` after an optional XML declaration,
 * comments and a DOCTYPE; null otherwise.
 *
 * This is not a content filter, on purpose. What keeps a hostile SVG harmless is that it is only
 * ever drawn in an <img> (see svgPicture); a pattern list over the text was bypassable and
 * refused ordinary diagrams.
 */
function pictureRoot(source: string): { start: number; end: number } | null {
  if (!source || source.length > SVG_MAX_BYTES || new TextEncoder().encode(source).length > SVG_MAX_BYTES) return null
  const root = rootTag(source)
  return root && endsWithSvg(source) ? root : null
}

const XLINK_NS = 'http://www.w3.org/1999/xlink'

/**
 * The id a `<use>` reference names when it is plainly `#` and an id, or null. Anything else (a space,
 * tab or line break anywhere, a `%` escape, an address before the `#`) is not read at all: the block
 * stays code (svgUseInstances). Chromium reads such a reference as a URL, trimming, dropping and
 * percent-decoding, and mirroring that took a new spelling per review round; a model's diagram never
 * spells a reference that way, so refusing them loses nothing and the count only sees exact matches.
 */
export function plainReferenceId(reference: string): string | null {
  return /^#[^\u0000-\u0020%]+$/.test(reference) ? reference.slice(1) : null
}

/**
 * The element instances Chromium would draw for the document, minus the document's own elements:
 * what its `<use>` elements add. A `<use>` draws a copy of the element its `#id` names, subtree
 * included, and that subtree may hold more `<use>` elements, so the count can grow exponentially
 * with the document's size. Each element is counted once (memoized), so this is linear in the
 * document. A reference cycle counts as infinite (Chromium draws nothing for one; refusing the
 * block is the safe side and a cycle is no ordinary diagram), and so does a nesting too deep to
 * walk. So does a `<use>` whose `href` or `xlink:href` is not plainly `#` and an id the document
 * holds verbatim (plainReferenceId): a missing target, an outside address or any other spelling
 * means no picture. A `<use>` with no reference draws nothing and adds nothing. Where an id
 * repeats the first element holds it, as in the browser.
 */
export function svgUseInstances(doc: Document): number {
  const all = Array.from(doc.getElementsByTagName('*'))
  const byId = new Map<string, Element>()
  for (const el of all) {
    const id = el.getAttribute('id')
    if (id && !byId.has(id)) byId.set(id, el)
  }
  const weight = new Map<Element, number>()
  const open = new Set<Element>()
  const refuse = (el: Element): number => {
    open.delete(el)
    weight.set(el, Infinity)
    return Infinity
  }
  const walk = (el: Element): number => {
    const known = weight.get(el)
    if (known !== undefined) return known
    if (open.has(el)) return Infinity
    open.add(el)
    let total = 1
    for (const child of Array.from(el.children)) total += walk(child)
    if (el.localName === 'use' && el.namespaceURI === SVG_NS) {
      for (const href of [el.getAttribute('href'), el.getAttributeNS(XLINK_NS, 'href')]) {
        if (href === null) continue
        const id = plainReferenceId(href)
        const target = id === null ? undefined : byId.get(id)
        if (!target) return refuse(el)
      }
      // `href` wins over `xlink:href` where both are set, as in SVG 2; the target is drawn once.
      const href = el.getAttribute('href') ?? el.getAttributeNS(XLINK_NS, 'href')
      if (href !== null) total += walk(byId.get(href.slice(1))!)
    }
    open.delete(el)
    weight.set(el, total)
    return total
  }
  try {
    return walk(doc.documentElement) - all.length
  } catch {
    return Infinity
  }
}

/**
 * The parsed copy of an SVG's source (no browsing context: no script runs and nothing loads), or
 * null where it is not well-formed XML or its `<use>` elements expand past SVG_MAX_USE_INSTANCES.
 */
function drawableDocument(source: string): Document | null {
  if (typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  // A failed parse adds a `parsererror` outside the SVG namespace; one the SVG itself names is in its namespace and draws.
  const failed = Array.from(doc.getElementsByTagName('parsererror')).some(el => el.namespaceURI !== SVG_NS)
  if (failed || doc.documentElement?.localName !== 'svg') return null
  return svgUseInstances(doc) > SVG_MAX_USE_INSTANCES ? null : doc
}

/** The picture's own title, as plain text for its alt: a `<title>` child of the root, trimmed, at most 120 characters. */
function titleOf(doc: Document): string {
  for (const child of Array.from(doc.documentElement.children)) {
    if (child.localName === 'title' && child.namespaceURI === SVG_NS) return (child.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
  }
  return ''
}

/**
 * The colour a picture's `currentColor` resolves to when its own SVG leaves it unset (issue 1240).
 * A picture is drawn in an <img>, and a page's colour never reaches inside one: `currentColor`
 * falls back to the document's initial black whatever the app's theme is, so a diagram that
 * leaves its colour to the page drew black on a dark theme. The scheme is read inside the image,
 * where `prefers-color-scheme` follows the dashboard's app, so the same picture is readable on
 * both themes without drawing it as markup. `:where(:root:not([color]))` is deliberate: it has
 * no specificity, so a diagram that sets its own `color` (attribute or rule) keeps it, and a
 * picture with no `color` of its own follows the theme.
 */
const THEME_COLOR_STYLE =
  '<style>:where(:root:not([color])){color:#111318}' +
  '@media (prefers-color-scheme: dark){:where(:root:not([color])){color:#ffffff}}</style>'

/**
 * An SVG reply block as a picture: the address for an <img>, and its title where it has one. The
 * <img> is the security boundary: an SVG drawn as an image runs no script, loads nothing but
 * data: addresses, and cannot navigate; in the app the renderer is sandboxed, navigation is
 * confined, and Copy Image copies a bitmap. The markup never enters the page. Null where the
 * block stays code: not an SVG, too big, not well-formed, drawing too many instances through
 * `<use>` (an <img> draws on the window's main thread, and a small SVG can freeze it), or not
 * encodable (a lone surrogate makes encodeURIComponent throw).
 */
export function svgPicture(source: string): { url: string; title: string } | null {
  const svg = source.trim()
  const root = pictureRoot(svg)
  if (!root) return null
  const namespace = declaresNamespace(svg.slice(root.start, root.end)) ? '' : ` xmlns="${SVG_NS}"`
  const named =
    `${svg.slice(0, root.start + 4)}${namespace}${svg.slice(root.start + 4, root.end)}` +
    `${THEME_COLOR_STYLE}${svg.slice(root.end)}`
  const doc = drawableDocument(named)
  if (!doc) return null
  try {
    return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(named)}`, title: titleOf(doc) }
  } catch {
    return null
  }
}

/** The address of an SVG reply block for an <img>, or null where it stays code (svgPicture). */
export function svgPictureUrl(source: string): string | null {
  return svgPicture(source)?.url ?? null
}

const VIEWS = 200
const views = new Map<string, 'source' | 'broken'>()

/** What a reply's svg block was left showing, by its source: kept past the remount when a streamed reply settles. */
export function svgBlockView(source: string): 'source' | 'broken' | undefined {
  return views.get(source)
}

/** Remember an svg block's view (undefined: the picture); the least recently set of 200 are forgotten. */
export function rememberSvgBlockView(source: string, view: 'source' | 'broken' | undefined): void {
  views.delete(source)
  if (view) views.set(source, view)
  if (views.size > VIEWS) views.delete(views.keys().next().value as string)
}
