// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { BOARD_POLL_MS } from '../src/renderer/src/state/kanban'
import { setKanbanHost, useKanban } from '../src/renderer/src/state/useKanban'

/**
 * Another client can make another board current while this one shows no board of its own (desktop#1135): the poll then
 * reads the new board, so the view must follow it and not keep a filter the new board's tasks do not match.
 */

type Outcome = { ok: true; result: unknown } | { ok: false; error: string }
let current = 'seabag'
let boardsReads = 0
/** The next boards reads fail this many times, as a blip would. */
let boardsFails = 0

const board = () => ({
  columns: [
    {
      name: 'todo',
      tasks: current === 'seabag' ? [{ id: 'a', title: 'Task a', assignee: 'work' }] : [{ id: 'b', title: 'Task b', assignee: 'atlas' }]
    },
    { name: 'done', tasks: [] }
  ],
  assignees: current === 'seabag' ? ['work'] : ['atlas']
})

const boards = () => ({
  current,
  boards: [
    { slug: 'seabag', name: 'SeaBag', total: 1, is_current: current === 'seabag' },
    { slug: 'other', name: 'Other', total: 1, is_current: current === 'other' }
  ]
})

function answer(_host: string | null, path: string): Outcome {
  if (path.startsWith('/api/plugins/kanban/boards')) {
    boardsReads++
    if (boardsFails > 0) {
      boardsFails--
      return { ok: false, error: 'blip' }
    }
    return { ok: true, result: boards() }
  }
  if (path.startsWith('/api/plugins/kanban/board')) return { ok: true, result: board() }
  return { ok: true, result: {} }
}

beforeEach(() => {
  localStorage.clear()
  current = 'seabag'
  boardsReads = 0
  boardsFails = 0
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (_method: string, path: string) => answer(null, path),
    keptHttp: async (url: string, path: string, _method?: string) => answer(url, path)
  }
})

afterEach(() => vi.useRealTimers())

const currentSlug = (hook: ReturnType<typeof renderHook<undefined, ReturnType<typeof useKanban>>>) =>
  hook.result().lists[0]?.boards.find(row => row.current)?.slug ?? null

describe('the board another client makes current (desktop#1135)', () => {
  it('re-reads the boards when an unpinned board read changed, so the list names the new one', async () => {
    vi.useFakeTimers()
    const host = 'follow-1'
    setKanbanHost(host)
    const hook = renderHook(() => useKanban(true, true), undefined)
    await settle()
    expect(currentSlug(hook)).toBe('seabag')
    expect(hook.result().board?.columns[0]?.tasks.map(t => t.id)).toEqual(['a'])
    expect(boardsReads).toBe(1)
    // Another client makes Other current: the poll's next read brings Other's lanes.
    current = 'other'
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS)
    await settle()
    expect(hook.result().board?.columns[0]?.tasks.map(t => t.id)).toEqual(['b'])
    expect(currentSlug(hook)).toBe('other')
    expect(boardsReads).toBe(2)
    hook.unmount()
  })

  it('asks the boards again on the next tick when the follow-up read failed', async () => {
    vi.useFakeTimers()
    setKanbanHost('follow-3')
    const hook = renderHook(() => useKanban(true, true), undefined)
    await settle()
    expect(currentSlug(hook)).toBe('seabag')
    current = 'other'
    boardsFails = 1
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS)
    await settle()
    // The board moved but the boards read was a blip: the list still names SeaBag.
    expect(hook.result().board?.columns[0]?.tasks.map(t => t.id)).toEqual(['b'])
    expect(currentSlug(hook)).toBe('seabag')
    // The next tick asks again, so the view does not keep the old board's filter for the session.
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS)
    await settle()
    expect(currentSlug(hook)).toBe('other')
    hook.unmount()
  })

  it('does not ask the boards again for a board the person picked', async () => {
    vi.useFakeTimers()
    setKanbanHost('follow-2')
    localStorage.setItem('conduit.kanbanBoard', 'seabag')
    const hook = renderHook(() => useKanban(true, true), undefined)
    await settle()
    expect(boardsReads).toBe(1)
    // The pinned board reads change (a task moved); its board is the one picked, so the boards list is not asked.
    current = 'other'
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS)
    await settle()
    expect(boardsReads).toBe(1)
    hook.unmount()
  })
})

describe('the board another client makes current, drawn (desktop#1135)', () => {
  const draw = async () => {
    const path = '../src/renderer/src/components/KanbanBoard.tsx'
    const { KanbanBoard } = (await import(/* @vite-ignore */ path)) as { KanbanBoard: unknown }
    const element = document.createElement('div')
    document.body.append(element)
    const root = createRoot(element)
    act(() =>
      root.render(
        createElement(KanbanBoard as never, {
          connected: true,
          bots: [
            { name: 'work', title: 'Work' },
            { name: 'atlas', title: 'Atlas' }
          ],
          tiles: [],
          segment: null,
          focus: null,
          onFocused: undefined
        } as never)
      )
    )
    await settle()
    return { element, root }
  }
  const laneNames = (element: HTMLElement) => [...element.querySelectorAll('section.lane')].map(lane => lane.getAttribute('aria-label'))
  const who = (element: HTMLElement) => element.querySelector('.board-who')?.textContent ?? ''

  it('leaves the old board’s Assigned to filter behind when the poll switches boards', async () => {
    vi.useFakeTimers()
    setKanbanHost('follow-drawn')
    const { element, root } = await draw()
    // Assigned to: work, whose only task is on SeaBag. Done is empty, so it folds out of the board.
    act(() => (element.querySelector('.board-who') as HTMLElement).click())
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    const option = [...document.querySelectorAll('[role="option"]')].find(row => row.textContent === 'Work') as HTMLElement | undefined
    expect(option).toBeDefined()
    act(() => option!.click())
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(who(element)).toContain('Work')
    expect(laneNames(element)).toEqual(['To Do'])
    // Another client makes Other current: its task is atlas's, so the old filter would empty every lane.
    current = 'other'
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS)
    await settle()
    expect(who(element)).toContain('Anyone')
    expect(laneNames(element)).toEqual(['To Do'])
    expect(element.querySelector('section.lane[aria-label="To Do"] button.card')?.textContent).toContain('Task b')
    act(() => root.unmount())
    element.remove()
  })
})
