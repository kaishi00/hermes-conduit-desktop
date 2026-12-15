/**
 * What a passage search skips in a reply, which aren't the reply's words: its head (the bot's name), its foot (time
 * and action row), a file link's type label, a board's cards (the reply's text leaves its board line out) and their
 * next-step chips, reaction counts, screen-reader notes (a code block's Copied) and notes, and the cards it draws in
 * place of a file, a page, a work link, a Desktop card or its Pulse line (the reply's source holds those directives
 * instead; desktop#1903), and a reply page kept as its HTML source when it is too large to serve (`pre.page-source`;
 * desktop#1907). So a showing counts as the reply's text does (a name like `Nova` holds `No`; desktop#1893's
 * review), and a selection reaching into them keeps only the reply's words (replySelection).
 */
export const NOT_REPLY_TEXT =
  '.reply-head, .reply-foot, .message-actions, .message-menu, .read-problem, .followed-up, .file-type, .shown, .shown-next, .reaction-chips, .sr-only, .file-card, .page-preview, .page-source, .work-links, .desktop-card-wrap, .pulse-added-line'

/** A reply's drawn characters, whitespace aside, each with the text node and offset it stands at. */
function drawnChars(root: HTMLElement): { chars: string; at: { node: Text; offset: number }[] } {
  const chars: string[] = []
  const at: { node: Text; offset: number }[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => (node.parentElement?.closest(NOT_REPLY_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  })
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i]!)) continue
      chars.push(text[i]!)
      at.push({ node, offset: i })
    }
  }
  return { chars: chars.join(''), at }
}

/** Where each showing of `target` starts in `chars`. */
function starts(chars: string, target: string): number[] {
  const found: number[] = []
  for (let i = chars.indexOf(target); i >= 0; i = chars.indexOf(target, i + 1)) found.push(i)
  return found
}

/**
 * The range of `passage` in a reply's drawn text, whitespace aside (the
 * selection it was pinned from may have had line breaks between blocks
 * that the text nodes don't), or null when the reply doesn't show it.
 * `at` picks which showing, from 0, when the reply holds it more than once
 * (issue 4524); past the last, the first.
 */
export function passageRange(root: HTMLElement, passage: string, at = 0): Range | null {
  const target = passage.replace(/\s+/g, '')
  if (!target) return null
  const drawn = drawnChars(root)
  const found = starts(drawn.chars, target)
  if (!found.length) return null
  const index = found[at] ?? found[0]!
  const start = drawn.at[index]!
  const end = drawn.at[index + target.length - 1]!
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset + 1)
  return range
}

/**
 * Which showing of `passage` in the reply `selection` was made on, from 0
 * (issue 4524): the showings that start before the selection does come
 * before it. 0 when the reply holds it once.
 */
export function passageOccurrence(root: HTMLElement, passage: string, selection: Range): number {
  const target = passage.replace(/\s+/g, '')
  if (!target) return 0
  const drawn = drawnChars(root)
  let before = 0
  for (const index of starts(drawn.chars, target)) {
    const point = drawn.at[index]!
    if (selection.comparePoint(point.node, point.offset) < 0) before++
  }
  return before
}
