/** A reply's selection: its text and the row it's in, when it lies within one finished reply. */
export function replySelection(): { key: string; text: string } | null {
  const selection = window.getSelection()
  const text = selection?.toString() ?? ''
  if (!selection || selection.rangeCount === 0 || !text.trim()) return null
  const range = selection.getRangeAt(0)
  const replyOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.assistant[data-key]')
  const start = replyOf(range.startContainer)
  if (!start || start !== replyOf(range.endContainer) || !start.dataset.key) return null
  // The reply's foot (its time and buttons) isn't the reply's words: a selection dragged into it stops before it.
  const foot = start.querySelector(':scope > .reply-foot')
  if (foot && range.intersectsNode(foot)) {
    const into = range.cloneRange()
    if (range.comparePoint(foot, 0) >= 0) into.setStartBefore(foot)
    const tail = into.toString().trim()
    const words = text.trimEnd()
    const kept = tail && words.endsWith(tail) ? words.slice(0, -tail.length).trimEnd() : words
    if (!kept.trim()) return null
    return { key: start.dataset.key, text: kept }
  }
  return { key: start.dataset.key, text }
}
