// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { backgroundWorkLine } from '../src/renderer/src/state/backgroundWork'
import { seenRunningProcesses } from '../src/renderer/src/state/processes'
import type { ChatTask } from '../src/renderer/src/state/chatTasks'

// A chat still working in the background says so on one line (desktop issue 779, Eric 2026-11-29).
const task = (id: string, status: string): ChatTask => ({ id, title: id, status, board: 'default', boardName: 'Default' })
const none = { agents: 0, turnRunning: false, processes: 0, tasks: [] as ChatTask[] }

describe('The background work line', () => {
  it('counts each kind still running beside "Working in the background"', () => {
    const line = backgroundWorkLine({ ...none, processes: 1, tasks: [task('a', 'running'), task('b', 'todo'), task('c', 'done')] })
    expect(line.headline).toBe('Working in the background')
    expect(line.details).toEqual(['Kanban · 1 of 3 running', 'Processes: 1'])
    expect(line).toMatchObject({ working: true, blocked: false, settled: false })
  })

  it('a process alone keeps the chat working', () => {
    const line = backgroundWorkLine({ ...none, processes: 1 })
    expect(line.headline).toBe('Working in the background')
    expect(line.details).toEqual(['Processes: 1'])
    expect(line.working).toBe(true)
  })

  it('waits for its agents once the turn has ended, and counts them while it runs', () => {
    const waiting = backgroundWorkLine({ ...none, agents: 2, tasks: [task('a', 'running')] })
    expect(waiting.headline).toBe('Waiting for 2 background agents')
    expect(waiting.details).toEqual(['Kanban · 1 of 1 running'])
    const running = backgroundWorkLine({ ...none, agents: 2, turnRunning: true })
    expect(running.headline).toBe('Working in the background')
    expect(running.details).toEqual(['Agents: 2'])
  })

  it('a blocked task alone is red and named, and still can’t be hidden', () => {
    const line = backgroundWorkLine({ ...none, tasks: [task('a', 'blocked')] })
    expect(line.headline).toBe('Kanban: 1 blocked')
    expect(line.details).toEqual([])
    expect(line).toMatchObject({ working: false, blocked: true, settled: false })
    const mixed = backgroundWorkLine({ ...none, tasks: [task('a', 'blocked'), task('b', 'running')] })
    expect(mixed.headline).toBe('Working in the background')
    expect(mixed.details).toEqual(['Kanban · 1 of 2 running · 1 blocked'])
    expect(mixed.blocked).toBe(true)
  })

  it('says it finished once nothing is open', () => {
    const line = backgroundWorkLine({ ...none, tasks: [task('a', 'done')] })
    expect(line.headline).toBe('Background work finished')
    expect(line).toMatchObject({ working: false, settled: true, details: [] })
  })
})

describe('The background work dock', () => {
  const props = { agents: [], running: false, processes: [], tasks: [], chatKey: 'c1', steer: async () => true, stop: async () => undefined, tail: async () => null, kill: async () => null }
  async function draw(extra: Record<string, unknown>) {
    const path = '../src/renderer/src/components/BackgroundWorkDock.tsx'
    const { BackgroundWorkDock } = (await import(/* @vite-ignore */ path)) as { BackgroundWorkDock: unknown }
    const box = document.createElement('div')
    document.body.append(box)
    const root = createRoot(box)
    const render = (more: Record<string, unknown>) => act(() => root.render(createElement(BackgroundWorkDock as never, { ...props, ...more })))
    render(extra)
    return { box, root, render }
  }

  it('draws nothing for a chat with no background work', async () => {
    const { box, root } = await draw({})
    expect(box.querySelector('.background-work-dock')).toBeNull()
    act(() => root.unmount())
  })

  it('is one working line for processes and tasks, opening to both, with no ×', async () => {
    const { box, root } = await draw({
      processes: [{ id: 'p1', command: 'npm run dev', status: 'running' }],
      tasks: [task('a', 'running')]
    })
    expect(box.querySelectorAll('.background-work-dock')).toHaveLength(1)
    expect(box.querySelector('.plan-toggle canvas.orb[data-state="working"]')).not.toBeNull()
    expect(box.querySelector('.plan-toggle')?.textContent).toContain('Working in the background')
    expect(box.querySelector('.background-work-details')?.textContent).toBe('Kanban · 1 of 1 running · Processes: 1')
    expect(box.querySelector('.staged-remove')).toBeNull()
    act(() => (box.querySelector('.plan-toggle') as HTMLElement).click())
    const sections = [...box.querySelectorAll('.agent-section')].map(el => el.textContent)
    expect(sections).toEqual(['Background processes', 'Kanban tasks'])
    expect(box.querySelector('.process-command')?.textContent).toBe('npm run dev')
    expect(box.querySelector('.chat-task-open')).not.toBeNull()
    act(() => root.unmount())
  })

  it('stops spinning once the work is done, and × hides it until new work starts', async () => {
    const { box, root, render } = await draw({ tasks: [task('a', 'done')] })
    expect(box.querySelector('.plan-toggle canvas.orb')).toBeNull()
    expect(box.querySelector('.plan-toggle')?.textContent).toContain('Background work finished')
    act(() => (box.querySelector('.plan-toggle') as HTMLElement).click())
    act(() => (box.querySelector('.chat-task-open') as HTMLElement).click())
    act(() => (box.querySelector('.staged-remove') as HTMLElement).click())
    expect(box.querySelector('.background-work-dock')).toBeNull()
    render({ tasks: [task('a', 'done'), task('b', 'running')] })
    expect(box.querySelector('.background-work-dock')).not.toBeNull()
    // Back collapsed, without the finished task's panel.
    expect(box.querySelector('.plan-items')).toBeNull()
    expect(box.querySelector('.task-panel')).toBeNull()
    act(() => root.unmount())
  })

  it('leaves out a process that had already exited, but keeps one it saw running', async () => {
    const exited = { id: 'p0', command: 'old build', status: 'exited', output: '' }
    // The chat's seen-running gate lives in useAgents now; the dock receives its result.
    const seen = new Set<string>()
    const gated = (list: typeof exited[]) => seenRunningProcesses(seen, list as never) as typeof exited[]
    const { box, root, render } = await draw({ processes: gated([exited]) })
    expect(box.querySelector('.background-work-dock')).toBeNull()
    render({ processes: gated([exited, { id: 'p1', command: 'npm run dev', status: 'running', output: '' }]) })
    expect(box.querySelector('.plan-toggle')?.textContent).toContain('Working in the background')
    render({ processes: gated([exited, { id: 'p1', command: 'npm run dev', status: 'exited', output: '' }]) })
    expect(box.querySelector('.plan-toggle')?.textContent).toContain('Background work finished')
    act(() => (box.querySelector('.plan-toggle') as HTMLElement).click())
    expect([...box.querySelectorAll('.process-command')].map(el => el.textContent)).toEqual(['npm run dev'])
    act(() => root.unmount())
  })
})

describe('a process the chat saw running', () => {
  const running = { id: 'p1', title: 'build', status: 'running', startedAt: 1 } as never
  const exited = { id: 'p1', title: 'build', status: 'exited', startedAt: 1 } as never
  it('shows its exit in this chat but not in another', () => {
    const first = new Set<string>()
    expect(seenRunningProcesses(first, [running])).toEqual([running])
    expect(seenRunningProcesses(first, [exited])).toEqual([exited])
    const other = new Set<string>()
    expect(seenRunningProcesses(other, [exited])).toEqual([])
  })
})
