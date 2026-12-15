/**
 * Cards made for Hermes Desktop, after the phone's TranscriptDirectives and
 * DesktopCardBlock (#1522): a plugin with a client half has the agent write
 * a directive only Hermes Desktop draws, such as hermes-rich-ui's
 * `::richui{id="…"}`. Conduit doesn't rebuild those renderers: it shows a
 * card in the directive's place naming its plugin, and a click shows the
 * directive as written. The plugin's own `::conduit-board{…}` is hidden:
 * the board is drawn where the line is when the reply's turn showed it
 * (boards.ts placeBoards cuts the reply there), else from conduit_show's
 * tool row. Its `::conduit-pulse{…}` is drawn as one line saying what
 * Pulse took (pulseAdded.ts). A directive is one
 * at a word's start, `::name{…}` holding only `key="value"` attributes, at
 * least one; in a code span, a fence, a quote or a table cell it stays text,
 * and one still being written shows as text until its closing brace.
 */
import { gateway } from '../gateway'
import { t } from '../../../shared/i18n'
import { PULSE_ADDED, pulseAdded } from './pulseAdded'
import { foldTagLines } from './htmlInReplies'
import { replyMarkdownAsWritten } from './replyMarkdown'
import { $directiveClaims, hermesDirectives } from '../plugins/directives'

export interface Directive {
  name: string
  attributes: Record<string, string>
  /** As the agent wrote it. */
  source: string
}

const DIRECTIVE = /(^|\s)::([A-Za-z][\w-]*)\{((?:\s*[A-Za-z_][\w-]*="[^"\n]*")+\s*)\}/g
const ATTRIBUTE = /([A-Za-z_][\w-]*)="([^"\n]*)"/g
export const BOARD = 'conduit-board'

export function attributesOf(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const match of body.matchAll(ATTRIBUTE)) out[match[1]!] = match[2]!
  return out
}

/** Text and directives, in order; a directive's leading space stays with the text before it. */
export function segments(text: string): (string | Directive)[] {
  const out: (string | Directive)[] = []
  let at = 0
  for (const match of text.matchAll(DIRECTIVE)) {
    const start = match.index! + match[1]!.length
    if (start > at) out.push(text.slice(at, start))
    out.push({ name: match[2]!, attributes: attributesOf(match[3]!), source: text.slice(start, match.index! + match[0].length) })
    at = match.index! + match[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

/** The plugin a directive belongs to, as the card names it. */
export const pluginName = (name: string) => (name === 'richui' ? 'hermes-rich-ui' : name)

/** hermes-rich-ui's card id, only a well-formed one. */
export function richUiId(directive: Directive): string | null {
  const id = directive.attributes.id
  return directive.name === 'richui' && id && /^ru-[0-9a-f]{12}$/.test(id) ? id : null
}

export interface CardContent {
  title: string
  summary: string
}

/** hermes-rich-ui's card record: its author's plain-text fallback, `meta.title` (else the root's title) and `meta.summary`. */
export function richUiContent(json: unknown): CardContent | null {
  const body = (json ?? {}) as Record<string, unknown>
  if (body.ok !== true) return null
  const card = (body.card ?? {}) as Record<string, unknown>
  const surface = ((card.surface ?? {}) as Record<string, unknown>).createSurface as Record<string, unknown> | undefined
  if (!surface || typeof surface !== 'object') return null
  const meta = (((surface.dataModel ?? {}) as Record<string, unknown>).meta ?? {}) as Record<string, unknown>
  const components = Array.isArray(surface.components) ? (surface.components as Record<string, unknown>[]) : []
  const rootTitle = components.find(c => c?.id === 'root')?.title
  const clean = (value: unknown, limit: number) => (typeof value === 'string' ? value.trim().slice(0, limit) : '')
  const title = clean(meta.title, 200) || clean(rootTitle, 200)
  const summary = clean(meta.summary, 2000)
  return title || summary ? { title, summary } : null
}

const RETRY_MS = 5 * 60_000
const read = new Map<string, { at: number; content: Promise<CardContent | null> }>()

let host = ''

/** The dashboard signed in to: another one's cards are read again. */
export function setDesktopCardsHost(next: string): void {
  host = next
}

/** A card's contents, kept for the run; a failed read is asked again after five minutes. */
export function readRichUiCard(id: string): Promise<CardContent | null> {
  const key = `${host}\n${id}`
  const kept = read.get(key)
  if (kept && Date.now() - kept.at < RETRY_MS) return kept.content
  const content = gateway
    .http('GET', `/api/plugins/hermes-rich-ui/cards/${id}`, undefined, 15_000)
    .then(richUiContent)
    .catch(() => null)
    .then(answer => {
      // Only an answer stays for the run; nothing waits five minutes for it.
      if (answer) read.set(key, { at: Number.POSITIVE_INFINITY, content: Promise.resolve(answer) })
      return answer
    })
  read.set(key, { at: Date.now(), content })
  return content
}

/**
 * What speech says for a directive, and what it leaves out: a card is said, the board line isn't. A card a plugin that
 * is on draws here (plugins/directives.ts) is said as a card here, in any of the shapes Hermes reads.
 *
 * The reply's own tree decides which words are said (issue 1564): a directive the drawing turns into a card is said,
 * and one it draws as text — code, a quote, a table cell, a link's label, a fence still open at the reply's end — stays
 * as written, whatever its shape.
 */
export function withSpokenCards(markdown: string): string {
  const claims = $directiveClaims.get()
  const said = t('(There’s a card here.)')
  const replace = (d: Directive) =>
    d.name === BOARD || isPulseLine(d) ? '' : claims.has(d.name.toLowerCase()) ? said : t('(There’s a card here for Hermes Desktop.)')
  const words = (text: string, glued: boolean) =>
    (hermesDirectives(text, glued) ?? [text]).map(part => (typeof part === 'string' ? part : claims.has(part.name.toLowerCase()) ? said : part.source)).join('')
  // One text node, read as the drawing reads it: the reply's line breaks split it into words and directives.
  const say = (source: string) =>
    source
      .split('\n')
      .map(line =>
        segments(line)
          .map((part, at, all) => (typeof part === 'string' ? words(part, at > 0 && typeof all[at - 1] !== 'string') : replace(part)))
          .join('')
      )
      .join('\n')
  let out = ''
  let at = 0
  for (const [start, end] of spokenWords(markdown)) {
    if (start < at) continue
    out += `${markdown.slice(at, start)}${say(markdown.slice(start, end))}`
    at = end
  }
  return out + markdown.slice(at)
}

/** A node of the reply's parsed tree, as far as speech needs it: its source range and its children. */
type SpokenNode = { type: string; value?: string; children?: SpokenNode[]; position?: { start: { offset?: number | undefined }; end: { offset?: number | undefined } } }

/**
 * A fold's own words: `withFoldsApart` puts a blank line around a fold's tag lines before the drawing parses the reply,
 * so a line between them — or after the closing one in the same HTML block — is Markdown there and a directive on it is
 * a card. Read from the block's own lines at the node's range (an HTML node's `value` drops a container's prefix from
 * its continuation lines, while its position still counts them), with every HTML tag blanked at the same length, so
 * every offset still counts and the block's own code and quotes count as the drawing counts them. A block the rewrite
 * sets no line apart in — a `<div>` page that merely mentions `<details>` in its prose — stays raw HTML in the
 * drawing, which keeps the directive as its text, so it is read as written here too.
 */
function foldWords(node: SpokenNode, source: string, apart: Set<number>, found: [number, number][], depth: number): void {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (typeof start !== 'number' || typeof end !== 'number') return
  const block = source.slice(start, end)
  const first = source.slice(0, start).split('\n').length - 1
  const lines = block.split('\n').length
  let changed = false
  for (let line = first; line < first + lines && !changed; line++) changed = apart.has(line)
  if (!changed) return
  const words = block.replace(/<[^>\n]*>/g, tag => ' '.repeat(tag.length))
  for (const [from, to] of spokenWords(words, depth + 1)) found.push([from + start, to + start])
}

/** Where the reply's text sits in the source: every text node the drawing reads, outside what KEEPS_TEXT holds back. */
function spokenWords(markdown: string, depth = 0): [number, number][] {
  // Only a reply with a directive in it has anything to say as a card: most replies parse nothing here.
  if (!markdown.includes('::') || depth > 3) return []
  const apart = foldTagLines(markdown)
  const found: [number, number][] = []
  const walk = (node: SpokenNode) => {
    if (!node.children || KEEPS_TEXT.has(node.type)) return
    for (const child of node.children) {
      if (child.type === 'html') {
        foldWords(child, markdown, apart, found, depth)
        continue
      }
      if (child.type !== 'text') {
        walk(child)
        continue
      }
      const start = child.position?.start.offset
      const end = child.position?.end.offset
      if (typeof start !== 'number' || typeof end !== 'number' || !child.value?.includes('::')) continue
      found.push([start, end])
    }
  }
  // Read as the reply was written: the drawing rewrites math and folds before parsing, which moves every offset after them.
  walk(replyMarkdownAsWritten(markdown) as unknown as SpokenNode)
  return found
}

/** The plugin's Pulse line, well formed: drawn as a line, never as a card or said. */
const isPulseLine = (d: Directive) => d.name === PULSE_ADDED && !!pulseAdded(d.attributes)

type Node = { type: string; value?: string; children?: Node[]; data?: Record<string, unknown> }

/** Never cards: a quote is an example and a table cell is table text. */
const KEEPS_TEXT = new Set(['blockquote', 'tableCell', 'link', 'linkReference'])

/**
 * Text with the other shapes Hermes Desktop reads as a directive (`::name` alone, empty or single-quoted braces) as
 * `plugin-directive` elements: drawn by the plugin that claims the name, else as the text they are.
 */
function pluginDirectives(text: string, glued: boolean): Node[] {
  const parts = hermesDirectives(text, glued)
  if (!parts) return [{ type: 'text', value: text }]
  return parts.map(part =>
    typeof part === 'string'
      ? { type: 'text', value: part }
      : { type: 'pluginDirective', data: { hName: 'plugin-directive', hProperties: { dataName: part.name, dataSource: part.source } } }
  )
}

/** The remark step: a directive in a text node becomes a `desktop-card` element (or a `plugin-directive` one, above), the Pulse line a `pulse-added` one, and the board line goes. */
export function remarkDesktopCards() {
  const walk = (node: Node) => {
    if (!node.children || KEEPS_TEXT.has(node.type)) return
    const next: Node[] = []
    for (const child of node.children) {
      if (child.type !== 'text' || !child.value?.includes('::')) {
        walk(child)
        next.push(child)
        continue
      }
      const parts = segments(child.value)
      for (const [at, part] of parts.entries()) {
        // Words right after a directive don't start a word, so a `::name` glued to it stays text.
        if (typeof part === 'string') next.push(...pluginDirectives(part, at > 0 && typeof parts[at - 1] !== 'string'))
        else if (isPulseLine(part)) {
          const added = pulseAdded(part.attributes)!
          next.push({ type: 'pulseAdded', data: { hName: 'pulse-added', hProperties: { dataAt: added.at ? String(added.at) : '', dataError: added.error ?? '' } } })
        } else if (part.name !== BOARD)
          next.push({
            type: 'desktopCard',
            data: { hName: 'desktop-card', hProperties: { dataName: part.name, dataSource: part.source, dataId: richUiId(part) ?? '' } }
          })
      }
    }
    node.children = next
  }
  return (tree: Node) => walk(tree)
}

/**
 * `text` without the directives the drawing turns into cards (or the Pulse line or a board's hidden line): the
 * reply's words as a selection sees them, for finding a quote in the reply's source (desktop#1903). A directive in a
 * quote, a table cell or a link's words stays, as the drawing keeps it text (KEEPS_TEXT).
 */
export function withoutDesktopCards(text: string): string {
  if (!text.includes('::')) return text
  const cuts: [number, number][] = []
  const walk = (node: SpokenNode) => {
    if (!node.children || KEEPS_TEXT.has(node.type)) return
    for (const child of node.children) {
      if (child.type !== 'text') {
        walk(child)
        continue
      }
      const start = child.position?.start.offset
      const end = child.position?.end.offset
      if (typeof start !== 'number' || typeof end !== 'number' || !child.value?.includes('::')) continue
      let at = start
      for (const part of segments(text.slice(start, end))) {
        if (typeof part === 'string') at += part.length
        else {
          cuts.push([at, at + part.source.length])
          at += part.source.length
        }
      }
    }
  }
  walk(replyMarkdownAsWritten(text) as unknown as SpokenNode)
  if (!cuts.length) return text
  let out = ''
  let cursor = 0
  for (const [from, to] of cuts) {
    if (from < cursor) continue
    out += text.slice(cursor, from)
    cursor = to
  }
  return out + text.slice(cursor)
}
