import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { boardFrom } from '../src/renderer/src/state/boards'

// Two composed cards, each with one Copy action: the shape conduit_show
// answered for a pair of drafted texts (the phone drew a Copy button on each).
const drafted = (title: string, words: string, primary = false) => ({
  type: 'composed',
  title,
  sections: [{ items: [{ kind: 'text', text: words }] }],
  actions: [{ label: 'Copy', action: 'copy', target: words, symbol: 'doc.on.doc', ...(primary ? { style: 'primary' } : {}) }]
})
const answer = {
  ok: true,
  directive: '::conduit-board{id="cb-0123456789ab"}',
  cards: [drafted('Text 1', 'First text.', true), drafted('Text 2', 'Second text.')],
  markdown: '### Text 1\n\nFirst text.\n\nCopy: First text.\n\n### Text 2\n\nSecond text.\n\nCopy: Second text.'
}

async function draw(board: unknown): Promise<string> {
  // The component is the renderer's, checked by tsconfig.web.json.
  const path = '../src/renderer/src/components/BoardView.tsx'
  const { BoardView } = (await import(/* @vite-ignore */ path)) as { BoardView: unknown }
  return renderToStaticMarkup(createElement(BoardView as never, { board }))
}

describe('composed cards on desktop', () => {
  it('draws two composed cards, each with its own Copy button, not the board’s Markdown', async () => {
    const board = boardFrom('conduit_show', answer, undefined)!
    expect(board.cards.map(card => card.title)).toEqual(['Text 1', 'Text 2'])
    const html = await draw(board)
    expect(html.match(/<button[^>]*>Copy<\/button>/g)).toHaveLength(2)
    expect(html).toContain('First text.')
    expect(html).toContain('Second text.')
    // The Markdown's "Copy: <text>" rows are not what's drawn.
    expect(html).not.toContain('Copy: First text.')
  })

  it('draws a composed card’s elements and its open and copy buttons in a section', async () => {
    const card = {
      type: 'composed',
      title: 'Order',
      sections: [
        { items: [{ kind: 'text', text: 'Ready', role: 'heading' }, { kind: 'metric', label: 'Total', value: '$42' }, { kind: 'badge', text: 'Paid' }] },
        { items: [{ kind: 'divider' }, { kind: 'progress', progress: 0.5, label: 'Shipped' }, { kind: 'icon', symbol: 'shippingbox' }] },
        {
          items: [
            { kind: 'button', label: 'Track', action: 'open', target: 'https://example.com/track' },
            { kind: 'button', label: 'Copy code', action: 'copy', target: 'ABC123' }
          ]
        }
      ]
    }
    const board = boardFrom('conduit_show', { ok: true, cards: [card], markdown: 'fallback' }, undefined)!
    expect(board.cards).toHaveLength(1)
    const html = await draw(board)
    for (const words of ['Ready', 'Total', '$42', 'Paid', 'Shipped', '>Track<', '>Copy code<']) expect(html).toContain(words)
    expect(html).toContain('width:50%')
  })

  it('draws a copy action on a kind it already drew', async () => {
    const stats = { type: 'stats', stats: [{ label: 'Steps', value: '8,412' }], actions: [{ label: 'Copy', action: 'copy', target: '8,412 steps' }] }
    const html = await draw(boardFrom('conduit_show', { ok: true, cards: [stats] }, undefined)!)
    expect(html.match(/<button[^>]*>Copy<\/button>/g)).toHaveLength(1)
  })

  it('draws fields, taps and sends, and shows the Markdown whole for app links, new inputs, state and nested sections', () => {
    const drawn = [
      { kind: 'field', id: 'when', input: 'date' },
      { kind: 'button', label: 'Book', action: 'tap', id: 'book' },
      { kind: 'button', label: 'Ask', action: 'send', target: 'Book it' }
    ]
    for (const item of drawn) {
      const card = { type: 'composed', sections: [{ items: [{ kind: 'text', text: 'Hi' }, item] }] }
      expect(boardFrom('conduit_show', { ok: true, cards: [card], markdown: 'fallback' }, undefined)?.cards).toHaveLength(1)
    }
    const waiting = [
      { sections: [{ items: [{ kind: 'text', text: 'Hi' }, { kind: 'button', label: 'Map', action: 'open', target: 'maps:?q=Cafe' }] }] },
      { sections: [{ items: [{ kind: 'field', id: 'n', input: 'slider', min: 1, max: 9 }] }] },
      { sections: [{ items: [{ kind: 'button', label: 'Go', action: 'run', on: 'go' }] }] },
      { state: [{ name: 'n', number: 1 }], sections: [{ items: [{ kind: 'text', text: 'Hi' }] }] },
      { code: 'function go() {}', sections: [{ items: [{ kind: 'text', text: 'Hi' }] }] },
      { sections: [{ id: 'a', items: [{ kind: 'text', text: 'Hi' }] }, { in: 'a', items: [{ kind: 'text', text: 'There' }] }] },
      { sections: [{ items: [{ kind: 'text', text: 'Hi', bind: [{ to: 'text', expr: 'n' }] }] }] }
    ]
    for (const shape of waiting) {
      const card = { type: 'composed', ...shape }
      expect(boardFrom('conduit_show', { ok: true, cards: [card], markdown: 'fallback' }, undefined)).toMatchObject({ cards: [], markdown: 'fallback' })
    }
  })

  it('draws a composed card’s text even without a Markdown when its image isn’t on https', () => {
    const card = { type: 'composed', sections: [{ items: [{ kind: 'text', text: 'Hi' }, { kind: 'image', url: 'http://example.com/a.png' }] }] }
    expect(boardFrom('conduit_show', { ok: true, cards: [card] }, undefined)?.cards).toHaveLength(1)
  })

  it('shows the Markdown for a composed card that would draw blank: icons, a divider, empty text, an image not on https', () => {
    const blanks = [
      [{ kind: 'icon', symbol: 'star' }],
      [{ kind: 'divider' }, { kind: 'text', text: ' ' }, { kind: 'badge', text: '' }],
      [{ kind: 'image', url: 'http://example.com/a.png' }]
    ]
    for (const items of blanks) {
      const card = { type: 'composed', sections: [{ items }] }
      expect(boardFrom('conduit_show', { ok: true, cards: [card], markdown: 'fallback' }, undefined)).toMatchObject({ cards: [], markdown: 'fallback' })
    }
  })
})
