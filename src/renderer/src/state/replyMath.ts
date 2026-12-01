/**
 * Math in a reply (issue 3572), as the phone reads it: `$…$` and `\(…\)` inline
 * with the words around them, `$$…$$` and `\[…\]` on lines of their own as a
 * formula block. remark-math reads only dollars, so each formula found here is
 * written the one way it reads without guessing: inline as `$$…$$` inside the
 * line (single dollars are off, so a price never opens a formula), a block as
 * `$$` lines around its source. Code spans and fenced code stay as written.
 *
 * A single dollar opens a formula only with a character other than a space
 * right after it, and closes one only with a character other than a space
 * right before it and no letter or digit right after it, on the same line, so
 * "$5 and $10" and "$HOME and $PATH" stay text (Pandoc's rule, with letters
 * too). `\$` is a dollar. `\(…\)` may run across a line break, not a blank
 * line. The phone's half is InlineMathMarks (hermes-conduit).
 */

const FENCE = /^\s{0,3}(`{3,}(?!.*`)|~{3,})/

/** The code spans in `text`: a run of backticks up to the next run of the same length. */
export function codeSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  if (!text.includes('`')) return spans
  let i = 0
  while (i < text.length) {
    if (text[i] !== '`') {
      i++
      continue
    }
    let run = i
    while (run < text.length && text[run] === '`') run++
    const length = run - i
    let search = run
    let closed = false
    while (search < text.length) {
      if (text[search] !== '`') {
        search++
        continue
      }
      let end = search
      while (end < text.length && text[end] === '`') end++
      if (end - search === length) {
        spans.push([i, end])
        i = end
        closed = true
        break
      }
      search = end
    }
    if (!closed) i = run
  }
  return spans
}

/** The longest formula drawn, in characters: a longer one stays as written (the phone's InlineMathMarks.maximumLength). */
export const MAXIMUM_LENGTH = 600

/** How far past `\(` its close is looked for: room for the spaces around the longest formula drawn (the phone's searchLength). */
export const SEARCH_LENGTH = 2 * MAXIMUM_LENGTH

/** An inline link's `(address "title")` after its `]`. */
const DESTINATION = String.raw`\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"\n]*")?\)`
/** A link's `[label]`: escapes, and brackets one level deep, as the parser takes them (`[the [main] branch]`, `[a\]b]`). */
const LABEL = String.raw`\[(?:\\.|[^\[\]\\\n]|\[(?:\\.|[^\[\]\\\n])*\])*\]`
const DESTINATION_PATTERN = new RegExp(String.raw`\]` + DESTINATION, 'g')
const INLINE_LINK_PATTERN = new RegExp(LABEL + DESTINATION, 'g')
/** A thematic break's line: `---`, `***` or `___`, spaces allowed between. */
const THEMATIC_BREAK = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/

/**
 * The link addresses in `text`, where a `$` is never a formula: an inline link's `[…](here)`,
 * a reference definition's `[1]: here`, an autolink's `<here>` and a bare web address.
 */
export function linkDestinations(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = []
  if (text.includes('](')) {
    for (const m of text.matchAll(DESTINATION_PATTERN)) found.push([m.index + 1, m.index + m[0].length])
  }
  if (text.includes(']:')) found.push(...referenceDefinitions(text))
  if (text.includes('<')) {
    for (const m of text.matchAll(/<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]*>/g)) found.push([m.index, m.index + m[0].length])
  }
  if (text.includes('://') || text.includes('www.')) {
    // It ends before a `\)`, so `\(\text{https://…}\)` keeps its close (issue 3591), and at a `)` it
    // didn't open, as the phone's MarkdownTildes reads it: `(https://example.com/)$x$` (issue 3612).
    for (const m of text.matchAll(/\b(?:https?:\/\/|www\.)(?:[^\s<$\\]|\\(?!\))|\$(?!\$))*/g)) {
      found.push([m.index, m.index + bareAddressLength(m[0])])
    }
  }
  return found
}

/** How much of a bare address match is the address: up to a `)` it didn't open. An escaped `\(` or `\)` is its own. */
function bareAddressLength(match: string): number {
  let depth = 0
  for (let i = 0; i < match.length; i++) {
    const c = match[i]
    if (c === '\\' && i + 1 < match.length) {
      i++
    } else if (c === '(') {
      depth++
    } else if (c === ')') {
      if (depth === 0) return i
      depth--
    }
  }
  return match.length
}

/** The inline links' addresses, `](…)`: a formula holding a whole one would hide the link, so none may (issue 3591). */
export function inlineLinkDestinations(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = []
  if (!text.includes('](')) return found
  // A whole link, its `[label]` too: `](x)` with no label is text.
  for (const m of text.matchAll(INLINE_LINK_PATTERN)) found.push([m.index, m.index + m[0].length])
  return found
}

/**
 * The reference definitions' lines the parser takes out of the text: one at the start, after a
 * blank line, a heading, a thematic break or another definition. One continuing a paragraph is text, so its formulas
 * draw (issue 3591). `[^1]:` is a footnote, whose text is the reply's own.
 */
export function referenceDefinitions(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = []
  for (const m of text.matchAll(/^ {0,3}\[(?!\^)[^\]\n]+\]:[^\n]*/gm)) {
    const start = m.index
    const lineStart = start === 0 ? -1 : text.lastIndexOf('\n', start - 2) + 1
    const previous = start === 0 ? '' : text.slice(lineStart, start - 1)
    const last = found[found.length - 1]
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(previous) || THEMATIC_BREAK.test(previous)
    if (start === 0 || !previous.trim() || heading || (last !== undefined && last[0] === lineStart)) found.push([start, start + m[0].length])
  }
  return found
}

export type MathSpan = { start: number; end: number; latex: string; display: boolean }

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c)
const isWordCharacter = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c)

/** The inline formulas in a paragraph's text, outside its code spans. */
export function inlineMath(text: string): MathSpan[] {
  if (!text.includes('$') && !text.includes('\\(')) return []
  const code = codeSpans(text)
  // A link address keeps its own dollars: a formula may not open or close inside one, though a
  // formula may hold an address (`$$\text{https://example.com}$$`).
  const links = linkDestinations(text)
  const inlineLinks = inlineLinkDestinations(text)
  const inLink = (at: number) => links.some(([s, e]) => at >= s && at < e)
  /** Inside a code span or a link address: never a formula's start. */
  const isExcluded = (at: number) => inLink(at) || code.some(([s, e]) => at >= s && at < e)
  /** A formula may not touch a code span, open or close inside a link address, or hold a whole inline link's. */
  const holdsLink = (start: number, end: number) => inlineLinks.some(([s, e]) => start < s && e <= end)
  const isRefused = (start: number, end: number) =>
    code.some(([s, e]) => start < e && s < end) ||
    inLink(start) ||
    inLink(end - 1) ||
    holdsLink(start, end)
  // The close of a `$…$` refused for holding a whole link opens nothing: it's that pair's, not the
  // next formula's (`$$[docs](/help)$$ and $$x$$`). Formulas inside its label are still read.
  const spentCloses = new Set<number>()
  /** Where each inline link's address starts, by the link's start: its label is stepped over whole. */
  const addressAt = new Map<number, number>()
  for (const [s, e] of inlineLinks) {
    const address = links.find(([ds, de]) => de === e && ds > s)
    if (address) addressAt.set(s, address[0])
  }
  /**
   * The close a pair opened at `from` would take with each link's label stepped over, or -1: the
   * scan's own rules otherwise, so it stops at the line's end and at the first dollar it meets,
   * an address's included (`$[a](/x$?q)$`: the address's dollar would have closed the pair).
   */
  const carriedClose = (from: number, double: boolean): number => {
    let j = from
    while (j < text.length && text[j] !== '\n') {
      const address = addressAt.get(j)
      if (address !== undefined) {
        j = address
        continue
      }
      if (text[j] === '\\') {
        if (text[j + 1] === '\n') return -1
        j += 2
        continue
      }
      if (text[j] === '$') {
        if (double) return text[j + 1] === '$' ? j : -1
        return !isSpace(text[j - 1]) && text[j + 1] !== '$' && !isWordCharacter(text[j + 1]) ? j : -1
      }
      j++
    }
    return -1
  }
  const spans: MathSpan[] = []
  let i = 0
  while (i < text.length) {
    if (isExcluded(i)) {
      i++
      continue
    }
    const c = text[i]
    if (c === '\\') {
      if (text[i + 1] === '(') {
        // The close is looked for only as far as a formula may run, so unclosed `\(`s stay linear.
        const found = text.slice(i + 2, i + 2 + SEARCH_LENGTH + 2).indexOf('\\)')
        const close = found < 0 ? -1 : i + 2 + found
        const latex = close < 0 ? '' : text.slice(i + 2, close)
        if (close >= 0 && latex.trim() && latex.trim().length <= MAXIMUM_LENGTH && !/\n\s*\n/.test(latex) && !isRefused(i, close + 2)) {
          spans.push({ start: i, end: close + 2, latex: latex.trim(), display: false })
          i = close + 2
          continue
        }
      }
      // An escaped character, `\$` included, is text.
      i += 2
      continue
    }
    if (c !== '$') {
      i++
      continue
    }
    const double = text[i + 1] === '$'
    const open = double ? 2 : 1
    if (spentCloses.has(i)) {
      i += open
      continue
    }
    const from = i + open
    // Only a single dollar needs a character other than a space beside it: `$$ x+y $$` is a formula.
    if (from >= text.length || (!double && isSpace(text[from])) || text[from] === '$') {
      i += open
      continue
    }
    let j = from
    let found = -1
    while (j < text.length && text[j] !== '\n') {
      if (text[j] === '\\') {
        // A backslash ending the line is a line break, not an escape.
        if (text[j + 1] === '\n') break
        j += 2
        continue
      }
      if (text[j] === '$') {
        if (double) {
          if (text[j + 1] === '$') found = j
        } else if (!isSpace(text[j - 1]) && text[j + 1] !== '$' && !isWordCharacter(text[j + 1])) {
          found = j
        }
        break
      }
      j++
    }
    const end = found < 0 ? -1 : found + open
    const latex = found < 0 ? '' : text.slice(from, found).trim()
    if (!latex || latex.length > MAXIMUM_LENGTH || isRefused(i, end)) {
      // The pair's own close, past a whole link, opens nothing (issue 3624): the scan carries on
      // through each link, over its label (whose dollars are its own formulas') and along its
      // address, and the first close it would accept is spent when the pair holds the link.
      const carried = carriedClose(from, double)
      if (carried >= 0 && text.slice(from, carried).trim() && holdsLink(i, carried + open)) spentCloses.add(carried)
      i += open
      continue
    }
    spans.push({ start: i, end, latex, display: double })
    i = end
  }
  return spans
}

/** A whole line that's one formula: `$$…$$` or `\[…\]`. */
function lineFormula(trimmed: string): string | null {
  const m = /^\$\$(.+)\$\$$/.exec(trimmed) ?? /^\\\[(.+)\\\]$/.exec(trimmed)
  // A line of only dollars is no formula.
  return m && !/^[\s$]*$/.test(m[1]!) ? m[1]!.trim() : null
}

function markInline(text: string): string {
  const spans = inlineMath(text)
  if (!spans.length) return text
  let out = ''
  let cursor = 0
  for (const span of spans) {
    out += text.slice(cursor, span.start)
    // A `$$…$$` in a sentence draws in display style, as on the phone.
    out += '$$' + (span.display ? '\\displaystyle ' : '') + span.latex.replace(/\n/g, ' ') + '$$'
    cursor = span.end
  }
  return out + text.slice(cursor)
}

/**
 * A formula block starting at `lines[i]` whose first line sits on its opening delimiter
 * (`$$\begin{aligned}`): it opens only when a line ending in its close follows before a
 * blank line and within BLOCK_LOOKAHEAD lines, so "$$5 is the price" stays a paragraph (the phone's mathBlockStart).
 */
export function blockWithFirstLine(lines: readonly string[], i: number): { close: string; first: string } | null {
  const trimmed = lines[i]!.trim()
  const open = trimmed.startsWith('$$') ? '$$' : trimmed.startsWith('\\[') ? '\\[' : null
  if (!open || lineFormula(trimmed) !== null) return null
  const close = open === '$$' ? '$$' : '\\]'
  const first = trimmed.slice(open.length)
  // A line of only dollars (`$$$`) opens nothing, as lineFormula reads it.
  if (!first.trim() || /^[\s$]*$/.test(first) || first.includes(close)) return null
  // Only the next BLOCK_LOOKAHEAD lines, so thousands of `$$x` lines don't parse in n² time.
  for (let j = i + 1; j < Math.min(lines.length, i + 1 + BLOCK_LOOKAHEAD); j++) {
    const line = lines[j]!.trim()
    if (!line) return null
    if (line.endsWith(close)) return { close, first }
  }
  return null
}

/** How many lines past its opening line a block carrying its first line may run (the phone's mathBlockLookahead). */
export const BLOCK_LOOKAHEAD = 200

/** `text` with every formula written the way remark-math reads it (see the top of this file). */
export function withMathMarked(text: string): string {
  if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) return text
  const lines = text.split('\n')
  const out: string[] = []
  let fence: string | null = null
  let mathClose: string | null = null
  let prose: string[] = []
  // Whether the paragraphs since the last one starting at the margin belong to a list item.
  let inList = false
  const flush = () => {
    if (prose.length) out.push(markInline(prose.join('\n')))
    prose = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (fence) {
      out.push(line)
      const m = FENCE.exec(line)
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !trimmed.slice(m[1]!.length).trim()) fence = null
      continue
    }
    if (mathClose) {
      if (trimmed === mathClose) {
        out.push('$$')
        mathClose = null
      } else if (trimmed.endsWith(mathClose)) {
        // `\end{aligned}$$`: the block's last line carries its close.
        out.push(trimmed.slice(0, -mathClose.length), '$$')
        mathClose = null
      } else {
        out.push(line)
      }
      continue
    }
    const fenceMatch = FENCE.exec(line)
    if (fenceMatch) {
      flush()
      if (/^ {0,3}\S/.test(line)) inList = false
      fence = fenceMatch[1]!
      out.push(line)
      continue
    }
    // Indented four spaces or more, a line is code or a list item's text, never a formula.
    const opensBlock = /^ {0,3}\S/.test(line)
    // A block at the margin ends a list: a heading, a quote, a rule, a fence or a formula block.
    if (opensBlock && /^ {0,3}(#{1,6}(\s|$)|>|([-*_])\s*(\3\s*){2,}$|\$\$|\\\[)/.test(line)) inList = false
    if (opensBlock && (trimmed === '$$' || trimmed === '\\[')) {
      flush()
      mathClose = trimmed === '$$' ? '$$' : '\\]'
      out.push('$$')
      continue
    }
    const carried = opensBlock ? blockWithFirstLine(lines, i) : null
    if (carried) {
      flush()
      mathClose = carried.close
      out.push('$$', carried.first)
      continue
    }
    const formula = opensBlock ? lineFormula(trimmed) : null
    if (formula !== null) {
      flush()
      out.push('$$', formula, '$$')
      continue
    }
    if (!trimmed) {
      flush()
      out.push(line)
      continue
    }
    if (opensBlock && !prose.length) inList = /^\s*([-*+]|\d{1,9}[.)])\s/.test(line)
    // Four spaces in, starting a paragraph outside a list, a line is an indented code
    // block's: written as it is.
    if (!opensBlock && !prose.length && !inList) {
      out.push(line)
      continue
    }
    prose.push(line)
  }
  flush()
  return out.join('\n')
}
