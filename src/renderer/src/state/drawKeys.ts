/**
 * React keys for one draw of a list. React needs each sibling's key once:
 * with two rows under one key it can lose track of one, which then stays on
 * the page after the rows are gone, over the next chat's empty page with the
 * welcome drawn under it. A key seen again in the same draw gets its count
 * after it, so every row is drawn and taken away under a key of its own.
 */
export function drawKeys(): (key: string) => string {
  const seen = new Map<string, number>()
  return key => {
    const count = seen.get(key) ?? 0
    seen.set(key, count + 1)
    return count ? `${key}\u0001${count}` : key
  }
}
