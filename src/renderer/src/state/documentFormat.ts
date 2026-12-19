export type DocumentFormat = 'heading' | 'bold' | 'italic' | 'link' | 'list' | 'table'
type Edit = { text: string; start: number; end: number }

/** Format only the explicit selection. Keep everything else in the document byte-for-byte unchanged. */
export function formatDocument(text: string, start: number, end: number, format: DocumentFormat): Edit {
  const left = Math.max(0, Math.min(start, end, text.length))
  const right = Math.max(left, Math.min(Math.max(start, end), text.length))
  const selected = text.slice(left, right)
  const replace = (from: number, to: number, value: string, selectionStart: number, selectionEnd: number): Edit =>
    ({ text: text.slice(0, from) + value + text.slice(to), start: from + selectionStart, end: from + selectionEnd })

  if (format === 'bold' || format === 'italic') {
    const mark = format === 'bold' ? '**' : '*'
    // Two stars mean bold. Only an odd paired run includes italic.
    const holds = (run: number) => (format === 'bold' ? run >= 2 : run % 2 === 1)
    // A star run opens or closes a span only where CommonMark pairs it: no space on the side
    // facing the text, and the nearest unmatched opener in the same paragraph decides whether the
    // run closes that opener or starts its own. Scanning the paragraph's runs left to right answers
    // that, so `a**b**c` still toggles while the closing run of `**a**` is not taken for the opener
    // around `x` in `**a**x**z**`. The scan spans soft line breaks (`**a\nb**`) and stops at the
    // paragraph break, because CommonMark pairs emphasis inside one paragraph only.
    const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
    const isPunct = (ch: string | undefined) => ch !== undefined && /[\p{P}\p{S}]/u.test(ch)
    const paragraphStart = (index: number): number => {
      let lineStart = index > 0 ? text.lastIndexOf('\n', index - 1) + 1 : 0
      while (lineStart > 0) {
        const prevEnd = lineStart - 1
        const prevStart = prevEnd > 0 ? text.lastIndexOf('\n', prevEnd - 1) + 1 : 0
        if (/^[ \t\r]*$/.test(text.slice(prevStart, prevEnd))) return lineStart
        lineStart = prevStart
      }
      return 0
    }
    const runRole = (from: number, to: number) => {
      if ((from > 0 && text[from - 1] === '*') || text[to] === '*') return { opens: false, closes: false }
      const stack: number[] = []
      let closed = false
      let opened = false
      for (let at = paragraphStart(from); at < to; ) {
        if (text[at] !== '*') { at++; continue }
        const start = at
        while (at < to && text[at] === '*') at++
        const before = text[start - 1]
        const after = text[at]
        const leftFlank = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
        const rightFlank = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
        let length = at - start
        let closedHere = false
        while (rightFlank && stack.length > 0 && length > 0) {
          const used = Math.min(stack[stack.length - 1], length)
          stack[stack.length - 1] -= used
          length -= used
          closedHere = true
          if (stack[stack.length - 1] === 0) stack.pop()
        }
        const openedHere = leftFlank && length > 0
        if (openedHere) stack.push(length)
        if (start === from) { closed = closedHere; opened = openedHere }
      }
      return { opens: opened, closes: closed }
    }
    let pairs = 0
    while (text[left - pairs - 1] === '*' && text[right + pairs] === '*') pairs++
    // A run that both closes an earlier opener and opens around the selection (`*a**b**c*`) is not
    // a clean pair: only a run whose sole role is opening (or closing) may toggle or unmark.
    const pureOpener = (run: { opens: boolean; closes: boolean }) => run.opens && !run.closes
    const pureCloser = (run: { opens: boolean; closes: boolean }) => run.closes && !run.opens
    if (selected && holds(pairs) && pureOpener(runRole(left - pairs, left)) && pureCloser(runRole(right, right + pairs)))
      return replace(left - mark.length, right + mark.length, selected, 0, selected.length)
    if (selected) {
      // The nearest star runs flanking the selection; their text is the flat span around it.
      let open = left
      while (open > 0 && text[open - 1] !== '*') open--
      let openStart = open
      while (openStart > 0 && text[openStart - 1] === '*') openStart--
      let close = right
      while (close < text.length && text[close] !== '*') close++
      let closeEnd = close
      while (closeEnd < text.length && text[closeEnd] === '*') closeEnd++
      const openLen = open - openStart
      const closeLen = closeEnd - close
      const content = text.slice(open, close)
      const openRun = openLen > 0 ? runRole(openStart, open) : { opens: false, closes: false }
      const closeRun = closeLen > 0 ? runRole(close, closeEnd) : { opens: false, closes: false }
      const opener = pureOpener(openRun)
      const closer = pureCloser(closeRun)
      // One run of the same length on both sides, no marks inside, and the two runs really open
      // and close it: the selection sits in a flat span. A span of this mark is never wrapped
      // again; a single clean pair is unmarked around the selection, anything else (a triple run,
      // another mark inside) stays as it is.
      if (opener && closer && openLen === closeLen && !content.includes('*')) {
        if (holds(openLen)) {
          if (openLen !== mark.length) return { text, start: left, end: right }
          // Spaces next to the selection leave the marks too: closing marks cannot follow one.
          const before = content.slice(0, left - open)
          const after = content.slice(right - open)
          const head = before.replace(/\s+$/, '')
          const tail = after.replace(/^\s+/, '')
          const gapBefore = before.slice(head.length)
          const gapAfter = after.slice(0, after.length - tail.length)
          const marked = (part: string) => (part ? mark + part + mark : '')
          const headValue = marked(head) + gapBefore
          const value = headValue + selected + gapAfter + marked(tail)
          return replace(openStart, closeEnd, value, headValue.length, headValue.length + selected.length)
        }
        // Another mark's flat span (`**hello world**` with Italic): this mark nests safely inside it.
      } else if (
        (opener && open === left && holds(openLen)) ||
        (closer && close === right && holds(closeLen)) ||
        (open === left && openRun.opens && openRun.closes) ||
        (close === right && closeRun.opens && closeRun.closes)
      ) {
        // A mark of this format that really opens or closes a span and touches the selection
        // outside a flat span, or a run that plays both roles (`*a**b**c*`): do not nest a second
        // one.
        return { text, start: left, end: right }
      }
    }
    const words = selected || 'text'
    return replace(left, right, mark + words + mark, mark.length, mark.length + words.length)
  }
  if (format === 'link') {
    const label = (selected || 'Link text').replace(/[\[\]\\]/g, '\\$&').replace(/[\r\n]+/g, ' ')
    const value = '[' + label + '](https://)'
    return replace(left, right, value, value.length - 9, value.length - 1)
  }
  // Selecting through a newline excludes the line that starts at the selection end.
  const last = right > left ? right - 1 : right
  if (format === 'table') {
    // Never replace highlighted prose with a table. Start an independent block after the selected line(s).
    const after = text.indexOf('\n', last)
    const at = after < 0 ? text.length : after
    const prefix = at === 0 ? '' : '\n\n'
    const table = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |'
    // A blank line already after the selection stays the table's only one (LF or CRLF).
    const blank = text[at + 1] === '\n' || (text[at + 1] === '\r' && text[at + 2] === '\n')
    const value = prefix + table + (at < text.length && !blank ? '\n' : '')
    return replace(at, at, value, prefix.length + 2, prefix.length + 10)
  }
  const from = left === 0 ? 0 : text.lastIndexOf('\n', left - 1) + 1
  const to = text.indexOf('\n', last)
  const limit = to < 0 ? text.length : to
  const lines = text.slice(from, limit)
  const marker = format === 'heading' ? '## ' : '- '
  const value = (lines || (format === 'heading' ? 'Heading' : 'Item')).split('\n').map(line => {
    if (!line) return line
    if (format === 'heading' && /^#{1,6} /.test(line)) return line.replace(/^#{1,6} /, marker)
    return line.startsWith(marker) ? line : marker + line
  }).join('\n')
  return replace(from, limit, value, marker.length, value.length)
}
