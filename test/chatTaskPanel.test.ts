// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { settle } from './hookHarness'

// A chat's Kanban task opens in a panel over the chat (desktop#593): read on its own board, with Open in Tasks beside Close.
type Outcome = { ok: true; result: unknown }
let calls: { method: string; path: string }[] = []

beforeEach(() => {
  localStorage.clear()
  calls = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: async (method: string, path: string): Promise<Outcome> => {
      calls.push({ method, path })
      if (path.startsWith('/api/plugins/kanban/tasks/t2')) {
        return { ok: true, result: { task: { id: 't2', title: 'Dig in', status: 'running', body: 'Find the cause' }, comments: [], events: [], links: { parents: [], children: [] } } }
      }
      return { ok: true, result: {} }
    },
    onEvent: () => () => undefined
  }
})

async function draw(onOpen?: (task: unknown) => void, status = 'running') {
  // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
  const path = '../src/renderer/src/components/BackgroundWorkDock.tsx'
  const { BackgroundWorkDock } = (await import(/* @vite-ignore */ path)) as { BackgroundWorkDock: unknown }
  const box = document.createElement('div')
  document.body.append(box)
  const root = createRoot(box)
  const render = (now: string) => {
    const tasks = [{ id: 't2', title: 'Dig in', status: now, assignee: 'scout', board: 'research', boardName: 'Research' }]
    act(() => root.render(createElement(BackgroundWorkDock as never, { ...noOtherWork, tasks, chatKey: 'c1', onOpenTask: onOpen, bots: [] })))
  }
  render(status)
  return { box, root, render }
}

// The dock's other kinds of work, none here.
const noOtherWork = { agents: [], running: false, processes: [], steer: async () => true, stop: async () => undefined, tail: async () => null, kill: async () => null }

const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click())

describe('A chat’s Kanban task in the chat', () => {
  it('opens the task over the chat from its row, on its own board, and Open in Tasks goes on to the board', async () => {
    const opened: unknown[] = []
    const { box, root } = await draw(task => opened.push(task))
    click(box.querySelector('.plan-toggle'))
    // The row is the button: no Open in Tasks link per row any more.
    expect(box.querySelector('.chat-task .link')).toBeNull()
    click(box.querySelector('.chat-task-open'))
    await settle()
    const panel = box.querySelector('.task-panel')
    expect(panel).not.toBeNull()
    expect(panel?.textContent).toContain('Find the cause')
    expect(calls.some(call => call.method === 'GET' && call.path.startsWith('/api/plugins/kanban/tasks/t2') && call.path.includes('board=research'))).toBe(true)
    // Tasks' board pick is left alone.
    expect(localStorage.getItem('conduit.kanbanBoard')).toBeNull()

    const go = [...(panel?.querySelectorAll('.task-panel-head button.link') ?? [])].find(button => button.textContent === 'Open in Tasks')
    click(go)
    expect(opened).toHaveLength(1)
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('has no Open in Tasks in a window without Tasks, and Close shuts the panel', async () => {
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    expect(box.querySelector('.task-panel-head button.link')).toBeNull()
    click(box.querySelector('.task-panel-head [aria-label="Close"]'))
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('closes on a press outside it, and stays on one inside', async () => {
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const press = (el: Element | null | undefined, button = 0) =>
      act(() => (el as Element).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button })))
    // Its own body keeps it open, and so does a right press outside.
    press(box.querySelector('.task-panel-scroll'))
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    press(box.querySelector('.plan-toggle'), 2)
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    // The chat behind it closes it.
    press(box.querySelector('.plan-toggle'))
    await settle()
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('Escape closes it', async () => {
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('a press on the row that opened it keeps the panel, not a fresh one', async () => {
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const reads = () => calls.filter(call => call.method === 'GET' && call.path.startsWith('/api/plugins/kanban/tasks/t2')).length
    const first = reads()
    // The row's click keeps the same task: a press there must not close and reopen the panel (its tab and drafts reset).
    act(() => box.querySelector('.chat-task-open')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    expect(reads()).toBe(first)
    act(() => root.unmount())
  })

  it('a press outside keeps it open while its edit form holds a draft', async () => {
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    click(box.querySelector('.task-panel .task-more [aria-label="More"]'))
    const edit = [...box.querySelectorAll('.task-panel .task-more-menu button')].find(button => button.textContent === 'Edit')
    click(edit)
    await settle()
    const form = box.querySelector('.task-edit')
    expect(form).not.toBeNull()
    act(() => box.querySelector('.plan-toggle')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await settle()
    // The draft stays: neither the panel nor the form goes.
    expect(box.querySelector('.task-panel')).not.toBeNull()
    expect(box.querySelector('.task-edit')).toBe(form)
    act(() => root.unmount())
  })

  it('a press outside keeps it open while its reply box holds a draft, and while the comment is being sent', async () => {
    let sent: (outcome: unknown) => void = () => undefined
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    const answer = conduit.httpOutcome as (method: string, path: string) => Promise<Outcome>
    conduit.httpOutcome = async (method: string, path: string) => {
      if (method === 'POST' && path.includes('/comments')) return new Promise(resolve => (sent = resolve))
      return answer(method, path)
    }
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const draft = box.querySelector('.task-reply textarea') as HTMLTextAreaElement
    expect(draft).not.toBeNull()
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, 'A note worth keeping')
      draft.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    act(() => box.querySelector('.plan-toggle')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await settle()
    // The typed reply stays: neither the panel nor the text goes.
    expect(box.querySelector('.task-panel')).not.toBeNull()
    expect((box.querySelector('.task-reply textarea') as HTMLTextAreaElement).value).toBe('A note worth keeping')

    // Send it: its text is the only copy until the send lands, so the same guard keeps the panel through it.
    const add = [...box.querySelectorAll('.task-reply button')].find(button => button.textContent === 'Add comment')
    click(add)
    await settle()
    act(() => box.querySelector('.plan-toggle')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    sent({ ok: true, result: {} })
    await settle()
    // Once it landed, the box is empty and a press outside closes the panel as usual.
    expect((box.querySelector('.task-reply textarea') as HTMLTextAreaElement).value).toBe('')
    act(() => box.querySelector('.plan-toggle')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await settle()
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('reads the open task again when the line sees it move on, not on an unchanged read', async () => {
    const { box, root, render } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const reads = () => calls.filter(call => call.method === 'GET' && call.path.startsWith('/api/plugins/kanban/tasks/t2')).length
    const first = reads()
    render('running')
    await settle()
    expect(reads()).toBe(first)
    render('review')
    await settle()
    expect(reads()).toBe(first + 1)
    act(() => root.unmount())
  })

  it('lets an attachment be saved from the panel: the board is the task’s own', async () => {
    const saved: unknown[] = []
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    const answer = conduit.httpOutcome as (method: string, path: string) => Promise<Outcome>
    conduit.httpOutcome = async (method: string, path: string) => {
      if (path.startsWith('/api/plugins/kanban/tasks/t2')) {
        calls.push({ method, path })
        return { ok: true, result: { task: { id: 't2', title: 'Dig in', status: 'done' }, comments: [], events: [], attachments: [{ id: 'a1', filename: 'report.md', size: 10 }], links: { parents: [], children: [] } } }
      }
      return answer(method, path)
    }
    conduit.saveKanbanAttachment = async (...args: unknown[]) => {
      saved.push(args)
      return 'saved'
    }
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const save = [...box.querySelectorAll('.task-panel button.secondary')].find(button => button.textContent === 'Save') as HTMLButtonElement | undefined
    expect(save?.disabled).toBe(false)
    click(save)
    await settle()
    expect(saved).toEqual([['a1', 'research', 'report.md']])
    act(() => root.unmount())
  })

  it('reads the open task again every 15 s while the window shows, and stops when it closes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    const reads = () => calls.filter(call => call.method === 'GET' && call.path.startsWith('/api/plugins/kanban/tasks/t2')).length
    const first = reads()
    act(() => vi.advanceTimersByTime(15_000))
    await settle()
    expect(reads()).toBe(first + 1)
    act(() => root.unmount())
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes when the task is gone from its board, and the line reads again', async () => {
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    const answer = conduit.httpOutcome as (method: string, path: string) => Promise<unknown>
    let deleted = false
    conduit.httpOutcome = async (method: string, path: string) => {
      if (deleted && path.startsWith('/api/plugins/kanban/tasks/t2')) return { ok: false, error: 'task not found', code: 404 }
      return answer(method, path)
    }
    const path = '../src/renderer/src/components/BackgroundWorkDock.tsx'
    const { BackgroundWorkDock } = (await import(/* @vite-ignore */ path)) as { BackgroundWorkDock: unknown }
    const box = document.createElement('div')
    document.body.append(box)
    const root = createRoot(box)
    let changed = 0
    const draw2 = (status: string) =>
      act(() =>
        root.render(
          createElement(BackgroundWorkDock as never, { ...noOtherWork,
            tasks: [{ id: 't2', title: 'Dig in', status, board: 'research', boardName: 'Research' }],
            chatKey: 'c1',
            bots: [],
            onTasksChanged: () => changed++
          })
        )
      )
    draw2('running')
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    expect(box.querySelector('.task-panel')).not.toBeNull()
    deleted = true
    draw2('done')
    await settle()
    expect(box.querySelector('.task-panel')).toBeNull()
    expect(changed).toBe(1)
    act(() => root.unmount())
  })

  it('a read still out from a closed panel leaves the task opened since alone', async () => {
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    const answer = conduit.httpOutcome as (method: string, path: string) => Promise<unknown>
    let late: (outcome: unknown) => void = () => undefined
    conduit.httpOutcome = async (method: string, path: string) => {
      if (path.startsWith('/api/plugins/kanban/tasks/t2')) return new Promise(resolve => (late = resolve))
      if (path.startsWith('/api/plugins/kanban/tasks/t3')) {
        return { ok: true, result: { task: { id: 't3', title: 'Write it up', status: 'running', body: 'The report' }, comments: [], events: [], links: { parents: [], children: [] } } }
      }
      return answer(method, path)
    }
    const path = '../src/renderer/src/components/BackgroundWorkDock.tsx'
    const { BackgroundWorkDock } = (await import(/* @vite-ignore */ path)) as { BackgroundWorkDock: unknown }
    const box = document.createElement('div')
    document.body.append(box)
    const root = createRoot(box)
    let changed = 0
    const tasks = [
      { id: 't2', title: 'Dig in', status: 'running', board: 'research', boardName: 'Research' },
      { id: 't3', title: 'Write it up', status: 'running', board: 'research', boardName: 'Research' }
    ]
    act(() => root.render(createElement(BackgroundWorkDock as never, { ...noOtherWork, tasks, chatKey: 'c1', bots: [], onTasksChanged: () => changed++ })))
    click(box.querySelector('.plan-toggle'))
    const rows = () => [...box.querySelectorAll('.chat-task-open')]
    click(rows()[0])
    await settle()
    click(rows()[1])
    await settle()
    expect(box.querySelector('.task-panel')?.textContent).toContain('The report')
    // t2's read comes back a 404 only now, after its panel closed.
    late({ ok: false, error: 'task not found', code: 404 })
    await settle()
    expect(box.querySelector('.task-panel')?.textContent).toContain('The report')
    expect(changed).toBe(0)
    act(() => root.unmount())
  })

  it('keeps the panel open when a late read fails for a reason other than 404', async () => {
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    let late: (outcome: unknown) => void = () => undefined
    conduit.httpOutcome = async (method: string, path: string) => {
      if (method === 'GET' && path.startsWith('/api/plugins/kanban/tasks/t2')) return new Promise(resolve => (late = resolve))
      return { ok: true, result: { task: { id: 't2', title: 'Dig in', status: 'running', body: 'Find the cause' }, comments: [], events: [], links: { parents: [], children: [] } } }
    }
    const { box, root } = await draw()
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    late({ ok: false, error: 'task not found', code: 500 })
    await settle()
    // The panel stays; the failed read is shown in it rather than closing the task.
    expect(box.querySelector('.task-panel')?.textContent).toContain("Couldn’t load this task")
    act(() => root.unmount())
  })

  it('a 404 arriving after the task was deleted from the panel leaves the chat alone', async () => {
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    let late: (outcome: unknown) => void = () => undefined
    let reads = 0
    conduit.httpOutcome = async (method: string, path: string) => {
      if (method === 'GET' && path.startsWith('/api/plugins/kanban/tasks/t2') && ++reads > 1) return new Promise(resolve => (late = resolve))
      if (method === 'GET' && path.startsWith('/api/plugins/kanban/tasks/t2')) {
        return { ok: true, result: { task: { id: 't2', title: 'Dig in', status: 'running', body: 'Find the cause' }, comments: [], events: [], links: { parents: [], children: [] } } }
      }
      return { ok: true, result: {} }
    }
    const dockPath = '../src/renderer/src/components/BackgroundWorkDock.tsx'
    const dialogPath = '../src/renderer/src/components/Dialogs.tsx'
    const { BackgroundWorkDock } = (await import(/* @vite-ignore */ dockPath)) as { BackgroundWorkDock: unknown }
    const { DialogHost } = (await import(/* @vite-ignore */ dialogPath)) as { DialogHost: unknown }
    const box = document.createElement('div')
    document.body.append(box)
    const root = createRoot(box)
    let changed = 0
    const tasks = [{ id: 't2', title: 'Dig in', status: 'running', board: 'research', boardName: 'Research' }]
    act(() => root.render(createElement('div', null,
      createElement(BackgroundWorkDock as never, { ...noOtherWork, tasks, chatKey: 'c1', bots: [], onTasksChanged: () => changed++ }),
      createElement(DialogHost as never)
    )))
    click(box.querySelector('.plan-toggle'))
    click(box.querySelector('.chat-task-open'))
    await settle()
    // Delete is in the panel's ⋯ menu.
    click(box.querySelector('.task-panel .task-more [aria-label="More"]'))
    const remove = [...box.querySelectorAll('.task-panel .task-more-menu button')].find(button => button.textContent === 'Delete…')
    expect(remove).not.toBeUndefined()
    click(remove)
    await settle()
    const confirm = [...box.querySelectorAll('button')].find(button => button.textContent === 'Delete' && button !== remove)
    click(confirm)
    await settle()
    expect(box.querySelector('.task-panel')).toBeNull()
    expect(changed).toBe(1)
    // The read that was already out when Delete closed the panel answers now.
    late({ ok: false, error: 'task not found', code: 404 })
    await settle()
    expect(box.querySelector('.task-panel')).toBeNull()
    expect(changed).toBe(1)
    act(() => root.unmount())
  })


  it('a delete that lands after another task opened leaves the new panel alone', async () => {
    const conduit = (window as unknown as { conduit: Record<string, unknown> }).conduit
    let deleted: (outcome: unknown) => void = () => undefined
    conduit.httpOutcome = async (method: string, path: string) => {
      if (method === 'DELETE' && path.startsWith('/api/plugins/kanban/tasks/t2')) return new Promise(resolve => (deleted = resolve))
      const id = path.startsWith('/api/plugins/kanban/tasks/t3') ? 't3' : 't2'
      return { ok: true, result: { task: { id, title: id === 't3' ? 'Write it up' : 'Dig in', status: 'running', body: id === 't3' ? 'The report' : 'Find the cause' }, comments: [], events: [], links: { parents: [], children: [] } } }
    }
    const dockPath = '../src/renderer/src/components/BackgroundWorkDock.tsx'
    const dialogPath = '../src/renderer/src/components/Dialogs.tsx'
    const { BackgroundWorkDock } = (await import(/* @vite-ignore */ dockPath)) as { BackgroundWorkDock: unknown }
    const { DialogHost } = (await import(/* @vite-ignore */ dialogPath)) as { DialogHost: unknown }
    const box = document.createElement('div')
    document.body.append(box)
    const root = createRoot(box)
    let changed = 0
    const tasks = [
      { id: 't2', title: 'Dig in', status: 'running', board: 'research', boardName: 'Research' },
      { id: 't3', title: 'Write it up', status: 'running', board: 'research', boardName: 'Research' }
    ]
    act(() => root.render(createElement('div', null,
      createElement(BackgroundWorkDock as never, { ...noOtherWork, tasks, chatKey: 'c1', bots: [], onTasksChanged: () => changed++ }),
      createElement(DialogHost as never)
    )))
    click(box.querySelector('.plan-toggle'))
    const rows = () => [...box.querySelectorAll('.chat-task-open')]
    click(rows()[0])
    await settle()
    // Delete is in the panel's ⋯ menu.
    click(box.querySelector('.task-panel .task-more [aria-label="More"]'))
    const remove = [...box.querySelectorAll('.task-panel .task-more-menu button')].find(button => button.textContent === 'Delete…')
    click(remove)
    await settle()
    const confirm = [...box.querySelectorAll('button')].find(button => button.textContent === 'Delete' && button !== remove)
    click(confirm)
    await settle()
    // The other task opens while the DELETE is still out.
    click(rows()[1])
    await settle()
    expect(box.querySelector('.task-panel')?.textContent).toContain('The report')
    deleted({ ok: true, result: {} })
    await settle()
    expect(box.querySelector('.task-panel')?.textContent).toContain('The report')
    expect(changed).toBe(0)
    act(() => root.unmount())
  })

})

afterEach(() => vi.useRealTimers())
