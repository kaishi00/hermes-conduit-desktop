export type DocumentFormat = 'heading' | 'bold' | 'italic' | 'link' | 'list' | 'table'
type Edit = { text: string; start: number; end: number }

/** Format only the explicit selection. Keep everything else in the document byte-for-byte unchanged, except that
 *  Bold or Italic on part of a phrase in that mark moves the phrase's own marks to the words kept in it (#2096). */
export function formatDocument(text: string, start: number, end: number, format: DocumentFormat): Edit {
  const left = Math.max(0, Math.min(start, end, text.length))
  const right = Math.max(left, Math.min(Math.max(start, end), text.length))
  const selected = text.slice(left, right)
  const replace = (from: number, to: number, value: string, selectionStart: number, selectionEnd: number): Edit =>
    ({ text: text.slice(0, from) + value + text.slice(to), start: from + selectionStart, end: from + selectionEnd })

  if (format === 'bold' || format === 'italic') {
    const mark = format === 'bold' ? '**' : '*'
    // Two stars mean bold. Only an odd paired run includes italic.
    let pairs = 0
    while (text[left - pairs - 1] === '*' && text[right + pairs] === '*') pairs++
    if (selected && (format === 'bold' ? pairs >= 2 : pairs % 2 === 1))
      return replace(left - mark.length, right + mark.length, selected, 0, selected.length)
    // Part of a phrase already in this mark: that part leaves it, the rest keeps it (desktop#2096).
    const span = selected ? markedSpan(text, left, right, format) : null
    if (span) {
      const before = text.slice(span.open, left)
      const after = text.slice(right, span.close)
      const kept = before.trimEnd()
      const space = before.slice(kept.length)
      const rest = after.trimStart()
      const lead = after.slice(0, after.length - rest.length)
      // A closing mark goes before the blank and an opening one after it, so both still count.
      const head = (kept ? mark + kept + mark : '') + space
      const value = head + selected + lead + (rest ? mark + rest + mark : '')
      const from = span.open - mark.length
      const edit = replace(from, span.close + mark.length, value, head.length, head.length + selected.length)
      // Each mark the split writes must still count where it lands (not after a comma or a backslash);
      // where one wouldn't, the selection is wrapped as before
      const closes = from + mark.length + kept.length
      const opens = from + head.length + selected.length + lead.length
      if ((!kept || canClose(edit.text, closes, closes + mark.length)) && (!rest || canOpen(edit.text, opens, opens + mark.length)))
        return edit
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

/** The phrase in `format` around a one-line selection that sits inside it, not at its marks: from the end
 *  of its opening run to the start of its closing one. Star runs read as the editor's buttons write them:
 *  two stars toggle bold, an odd run toggles italic. */
function markedSpan(text: string, left: number, right: number, format: 'bold' | 'italic'): { open: number; close: number } | null {
  // A selection ending in a backslash would escape the mark put after it
  if (text.slice(left, right).includes('\n') || text[right - 1] === '\\') return null
  const lineStart = left === 0 ? 0 : text.lastIndexOf('\n', left - 1) + 1
  const lineEnd = text.indexOf('\n', right) < 0 ? text.length : text.indexOf('\n', right)
  // Stars in a code span are code, so a line with one is wrapped as before
  if (text.slice(lineStart, lineEnd).includes('`')) return null
  const toggles = (run: number) => format === 'bold' ? Math.floor(run / 2) % 2 === 1 : run % 2 === 1
  let on = false
  let open = -1
  for (let i = lineStart; i < left;) {
    // An escaped star is a literal one
    if (text[i] === '\\') { i += 2; continue }
    if (text[i] !== '*') { i++; continue }
    let run = 0
    while (text[i + run] === '*') run++
    if (i + run > left) return null
    // A run that can't open (or close) emphasis where it stands, like the stars in 2 * 3, is literal
    if (toggles(run) && (on ? canClose(text, i, i + run) : canOpen(text, i, i + run))) { on = !on; open = i + run }
    i += run
  }
  if (!on) return null
  for (let i = right; i < lineEnd;) {
    if (text[i] === '\\') { i += 2; continue }
    if (text[i] !== '*') { i++; continue }
    let run = 0
    while (text[i + run] === '*') run++
    // Its mark is the run's first stars, the ones that close the phrase
    if (toggles(run) && canClose(text, i, i + run)) {
      // Only a phrase with no other marks in it: one that holds another (an italic inside the bold) or ends
      // inside the selection is wrapped as before, since splitting it would cross those marks. Underscores
      // count as marks too; an escaped star is no mark.
      return /[*_]/.test(text.slice(open, i).replace(/\\./g, '')) ? null : { open, close: i }
    }
    i += run
  }
  return null
}


/** The whole character (an emoji's both halves) at, or just before, a UTF-16 index. */
const charAt = (text: string, at: number) => { const code = text.codePointAt(at); return code === undefined ? undefined : String.fromCodePoint(code) }
const charBefore = (text: string, at: number) =>
  at >= 2 && /[\uDC00-\uDFFF]/.test(text[at - 1]) && /[\uD800-\uDBFF]/.test(text[at - 2]) ? text.slice(at - 2, at) : text[at - 1]
const blank = (c: string | undefined) => c === undefined || /\s/.test(c)
const punctuation = (c: string | undefined) => c !== undefined && /[\p{P}\p{S}]/u.test(c)

/** CommonMark's flanking rules for the star run at [from, to): whether it can open emphasis. A run after a
 *  backslash is escaped. */
function canOpen(text: string, from: number, to: number): boolean {
  const before = charBefore(text, from), after = charAt(text, to)
  return before !== '\\' && !blank(after) && (!punctuation(after) || blank(before) || punctuation(before))
}

/** Whether the star run at [from, to) can close emphasis. */
function canClose(text: string, from: number, to: number): boolean {
  const before = charBefore(text, from), after = charAt(text, to)
  return before !== '\\' && !blank(before) && (!punctuation(before) || blank(after) || punctuation(after))
}
