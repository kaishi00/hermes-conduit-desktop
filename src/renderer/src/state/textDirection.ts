/**
 * Each block of a reply reads its own direction from its first strong letter,
 * as the phone and GitHub do (desktop #943): a Hebrew or Arabic line with
 * English words in it reads right to left, an English one left to right, in
 * the same reply. Code keeps its own left-to-right.
 */

interface HastElement {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastElement[]
}

const BLOCKS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'th', 'td', 'dt', 'dd', 'summary'])

function visit(node: HastElement): void {
  if (node.type === 'element') {
    if (node.tagName === 'pre' || node.tagName === 'code') return
    if (node.tagName && BLOCKS.has(node.tagName) && node.properties?.dir === undefined) {
      node.properties = { ...node.properties, dir: 'auto' }
    }
  }
  for (const child of node.children ?? []) visit(child)
}

/** The rehype plugin: `dir="auto"` on each block a reply's text sits in. */
export function rehypeTextDirection() {
  return (tree: HastElement) => {
    visit(tree)
  }
}
