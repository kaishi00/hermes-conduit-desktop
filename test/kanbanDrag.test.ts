// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { drag, hold, letGo, place } from './pointerDrag'

const patch = vi.fn(async () => undefined)
const task = (id: string, status: string) => ({ id, title: `Task ${id}`, status, priority: 0, commentCount: 0 })
const board = {
  columns: [
    { name: 'todo', tasks: [task('a', 'todo')] },
    { name: 'ready', tasks: [] },
    { name: 'running', tasks: [task('r', 'running')] }
  ]
}
vi.mock('../src/renderer/src/state/useKanban', () => ({
  useKanban: () => ({
    boards: [],
    lists: [],
    host: null,
    slug: null,
    pickBoard: () => {},
    board,
    error: null,
    unavailable: false,
    defaultAssignee: null,
    reload: async () => {},
    patch,
    create: async () => null,
    remove: async () => {},
    comment: async () => {},
    detail: async () => null,
    live: false,
    touched: { revision: 0, ids: new Set<string>() }
  })
}))

async function drawBoard() {
  const path = '../src/renderer/src/components/KanbanBoard.tsx'
  const { KanbanBoard } = (await import(/* @vite-ignore */ path)) as { KanbanBoard: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(KanbanBoard as never, { connected: true, bots: [], tiles: [], segment: null } as never)))
  await settle()
  // Ready is empty, so it's folded into the strip; a card can still be dropped on it there.
  const lanes = [...host.querySelectorAll<HTMLElement>('section.lane')]
  expect(lanes.map(lane => lane.getAttribute('aria-label'))).toEqual(['To Do', 'Running'])
  place(lanes[0]!, { left: 0, top: 100, width: 280, height: 600 })
  place(lanes[1]!, { left: 600, top: 100, width: 280, height: 600 })
  place(host.querySelector<HTMLElement>('section.lane-folded[aria-label="Ready"]')!, { left: 400, top: 100, width: 100, height: 600 })
  const card = (id: string) => [...host.querySelectorAll<HTMLElement>('button.card')].find(b => b.textContent?.includes(`Task ${id}`))!
  place(card('a'), { left: 10, top: 140, width: 260, height: 80 })
  place(card('r'), { left: 610, top: 140, width: 260, height: 80 })
  return { host, root, lanes, card }
}

describe('dragging a Kanban card between lanes', () => {
  it('moves a card dropped on a lane it may go to, and opens nothing', async () => {
    patch.mockClear()
    const { host, root } = await drawBoard()
    const card = [...host.querySelectorAll<HTMLElement>('button.card')][0]!
    await drag(card, 450, 300)
    await settle()
    expect(patch).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), { status: 'ready' })
    // The click that ends a drag doesn't open the task.
    expect(host.querySelector('aside.task-panel')).toBeNull()
    act(() => root.unmount())
    host.remove()
  })

  it('leaves a card let go on a locked lane or its own where it was', async () => {
    patch.mockClear()
    const { host, root, card } = await drawBoard()
    // Running is Hermes' to move cards into.
    await drag(card('a'), 750, 300)
    await drag(card('a'), 150, 400)
    await settle()
    expect(patch).not.toHaveBeenCalled()
    act(() => root.unmount())
    host.remove()
  })

  it('still opens a card on a click', async () => {
    const { host, root, card } = await drawBoard()
    act(() => card('a').click())
    await settle()
    expect(host.querySelector('aside.task-panel')).not.toBeNull()
    act(() => root.unmount())
    host.remove()
  })

  it('keeps rolling the board while a card is held still at its edge, and stops on the drop', async () => {
    const { host, root, card } = await drawBoard()
    const lanes = host.querySelector<HTMLElement>('.board-lanes')!
    place(lanes, { left: 0, top: 100, width: 600, height: 600 })
    Object.defineProperty(lanes, 'scrollWidth', { configurable: true, value: 1e9 })
    Object.defineProperty(lanes, 'clientWidth', { configurable: true, value: 600 })
    const wait = (ms: number) => act(() => new Promise(done => setTimeout(done, ms)))
    // Held at the right edge with no further moves, past the 400 ms a dragover-fed roll used to give up after.
    await hold(card('a'), 598, 300)
    await wait(500)
    const after = lanes.scrollLeft
    await wait(150)
    expect(after).toBeGreaterThan(0)
    expect(lanes.scrollLeft).toBeGreaterThan(after)
    await letGo(card('a'), 598, 300)
    const dropped = lanes.scrollLeft
    await wait(100)
    expect(lanes.scrollLeft).toBe(dropped)
    act(() => root.unmount())
    host.remove()
  })
})
