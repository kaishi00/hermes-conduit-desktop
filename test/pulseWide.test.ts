import { describe, expect, it } from 'vitest'
import { groups, layout, packColumns, parseFeed, sideBrief } from '../src/renderer/src/state/pulse'

// Pulse across a wide window (desktop issue 1060): the brief's column, the card columns and the filters.
const feed = parseFeed({
  cards: [
    { id: 1, kind: 'brief', news: 'Three decisions wait on you', created_at: 1795000000 },
    { id: 2, kind: 'followup', item_id: 2, title: 'Record each decision', created_at: 1795000100 },
    { id: 3, kind: 'noticed', topic: 'commitment', item_id: 3, news: 'Cache rebuild blocked', look: { shape: 'status', facts: { label: 'Cache', state: 'warn' } } },
    { id: 4, kind: 'noticed', topic: 'promise', item_id: 4, news: 'Two reviews wait' },
    { id: 5, kind: 'noticed', topic: 'fact', news: 'Memory full', look: { shape: 'status', facts: { label: 'Memory', state: 'fail' } } },
    { id: 6, kind: 'followup', item_id: 6, title: 'Renewal question', created_at: 1795000200 },
    { id: 7, kind: 'noticed', topic: 'commitment', item_id: 7, news: 'All good', look: { shape: 'status', facts: { label: 'Backup', state: 'ok' } } },
    { id: 8, kind: 'followup', item_id: 8, title: 'Done already', done_at: 1795000300 }
  ]
})
const sections = layout(feed.cards, new Set([2]))

describe('Pulse on a wide window', () => {
  it('puts the open brief in a column of its own', () => {
    expect(sideBrief(sections)?.id).toBe(1)
    expect(sideBrief(layout(feed.cards.filter(c => c.kind !== 'brief'), new Set()))).toBeUndefined()
  })

  it('files each card into the shortest column so far, in order', () => {
    const cards = [1, 2, 3, 4, 5].map(id => ({ id }))
    const heights = new Map([
      [1, 300],
      [2, 100],
      [3, 100],
      [4, 100],
      [5, 100]
    ])
    expect(packColumns(cards, heights, 2).map(col => col.map(c => c.id))).toEqual([
      [1, 5],
      [2, 3, 4]
    ])
    // Not measured yet: each counts the same, so they alternate.
    expect(packColumns(cards, new Map(), 3).map(col => col.map(c => c.id))).toEqual([
      [1, 4],
      [2, 5],
      [3]
    ])
  })
})

describe("Pulse's filters", () => {
  it('names a heading each, Warning and Failing apart, counted, in the order they first come', () => {
    const open = [...sections.fresh, ...sections.earlier]
    expect(groups(open).map(g => [g.title, g.count, g.tone])).toEqual([
      ['Follow-ups', 2, undefined],
      ['Morning brief', 1, undefined],
      ['Warning', 1, 'warn'],
      ['Promise', 1, undefined],
      ['Failing', 1, 'fail'],
      // A status that's fine stays under its heading.
      ['Commitment', 1, undefined]
    ])
  })

  it('shows none while every card shares one heading', () => {
    expect(groups(feed.cards.filter(c => c.kind === 'followup'))).toEqual([])
  })
})

describe("Pulse's filter keys", () => {
  it('go by kind and topic, not the words', () => {
    const open = [...sections.fresh, ...sections.earlier]
    expect(groups(open).map(g => g.key)).toEqual(['kind:followup', 'kind:brief', 'status:warn', 'topic:promise', 'status:fail', 'topic:commitment'])
  })
})
