/** One contiguous edit. Line numbers are 1-based, selection offsets are in the textarea's LF text. */
export type DocumentChange = {
  earlier: string
  current: string
  earlierLine: number
  currentLine: number
  start: number
  end: number
}

// Keep terminators so a final newline or a change from CRLF to LF is reviewable too.
function lines(text: string): string[] {
  const parts = text.match(/[^\r\n]*(?:\r\n?|\n|$)/g)!
  parts.pop() // the empty match at the end
  return parts
}

/** Match equal lines in order inside the changed range. Bound both the comparison table
 * and the number of review cards. Large rewrites stay together in a single comparison. */
export function documentChanges(earlier: string, current: string): DocumentChange[] {
  if (earlier === current) return []
  if (earlier.length + current.length > 500_000) {
    return [{ earlier, current, earlierLine: 1, currentLine: 1, start: 0, end: current.replaceAll('\r\n', '\n').length }]
  }
  const a = lines(earlier)
  const b = lines(current)
  let first = 0
  while (first < a.length && a[first] === b[first]) first++
  let left = a.length
  let right = b.length
  while (left > first && right > first && a[left - 1] === b[right - 1]) {
    left--
    right--
  }

  const offsets = [0]
  for (const line of b) offsets.push(offsets.at(-1)! + line.length - Number(line.endsWith('\r\n')))
  const change = (i: number, j: number, untilA: number, untilB: number): DocumentChange => ({
    earlier: a.slice(i, untilA).join(''),
    current: b.slice(j, untilB).join(''),
    earlierLine: i + 1,
    currentLine: j + 1,
    start: offsets[j]!,
    end: offsets[untilB]!
  })
  const together = () => [change(first, first, left, right)]
  const rows = left - first
  const cols = right - first
  if (!rows || !cols || rows * cols > 200_000) return together()

  // Longest common subsequence of the remaining lines, stored by suffix.
  const width = cols + 1
  const lengths = new Uint32Array((rows + 1) * width)
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      const at = i * width + j
      lengths[at] = a[first + i] === b[first + j] ? 1 + lengths[at + width + 1]! : Math.max(lengths[at + width]!, lengths[at + 1]!)
    }
  }

  const edits: DocumentChange[] = []
  let i = first
  let j = first
  while (i < left || j < right) {
    if (i < left && j < right && a[i] === b[j]) {
      i++
      j++
      continue
    }
    const fromA = i
    const fromB = j
    while (i < left || j < right) {
      if (i < left && j < right && a[i] === b[j]) break
      const at = (i - first) * width + j - first
      if (j === right || (i < left && lengths[at + width]! >= lengths[at + 1]!)) i++
      else j++
    }
    if (edits.length >= 100) return together()
    edits.push(change(fromA, fromB, i, j))
  }
  return edits
}
