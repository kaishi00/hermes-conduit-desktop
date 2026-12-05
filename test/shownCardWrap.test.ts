import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

// Comments stripped, so a commented-out rule doesn't count.
const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// Every rule body whose selector list names this selector, also when it shares the list with others.
const bodies = (selector: string) => {
  const named = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])[^{}]*\\{([^}]*)\\}'
  return [...css.matchAll(new RegExp(named, 'g'))].map(m => m[1])
}

const detail = 'A sentence of about a hundred and twenty characters that used to run past the card’s right edge into the chat'

describe('a shown card’s detail text', () => {
  it('wraps inside the card, where `.meta` is one ellipsized line elsewhere', () => {
    const rule = bodies('.shown-card .meta').join('\n')
    expect(rule).toMatch(/white-space:\s*normal/)
    expect(rule).toMatch(/overflow-wrap:\s*anywhere/)
    // The app's own `.meta` stays a single line; only the card's wraps.
    expect(bodies('.meta').join('\n')).toMatch(/white-space:\s*nowrap/)
  })

  it('sits in a text column that may shrink, so its row cannot widen past the card', () => {
    // The list row, the timeline stop and the person head: same shape, a flex line with a nowrap detail inside.
    for (const selector of ['.shown-list li > div', '.shown-day li > span:not(.shown-time)', '.shown-person-head > div']) {
      const rule = bodies(selector).join('\n')
      expect(rule, selector).toMatch(/min-width:\s*0/)
      expect(rule, selector).toMatch(/flex:\s*1 1 auto/)
    }
    // The time column keeps its width instead of taking a share.
    expect(bodies('.shown-time').join('\n')).toMatch(/flex:\s*none/)
  })

  it('draws the list row the rules name: a detail div inside the row’s text column', async () => {
    // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
    const path = '../src/renderer/src/components/BoardView.tsx'
    const { BoardView } = (await import(/* @vite-ignore */ path)) as { BoardView: (props: { board: unknown }) => ReactElement }
    const board = {
      id: 'b1',
      cards: [{ type: 'list', title: 'Reading', list: [{ title: 'A long title', detail, value: '12 min' }] }],
      next: []
    }
    const html = renderToStaticMarkup(createElement(BoardView, { board }))
    expect(html).toContain('<ul class="shown-list">')
    // `li > div` holds the title and the `.meta` detail; the value is the row's right column.
    expect(html).toMatch(/<li><div><strong>A long title<\/strong><div class="meta">/)
    expect(html).toContain('class="shown-value"')
  })
})
