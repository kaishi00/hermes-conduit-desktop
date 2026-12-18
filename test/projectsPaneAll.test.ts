// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async () => ({ ok: true }),
    rpc: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params })
      if (method === 'projects.tree')
        return {
          projects: [
            { id: 'p_site', name: 'Site', path: '/work/site', session_count: 1, is_auto: false, lastActive: 2 },
            { id: 'auto', name: 'Scratch', path: '/work/scratch', session_count: 1, is_auto: true, lastActive: 1 }
          ]
        }
      if (method === 'projects.project_sessions')
        return { project: { id: 'p_site', name: 'Site', repos: [{ path: '/work/site', groups: [{ id: 'g', label: 'main', sessions: [{ id: 's1', title: 'Fix header', last_active: 1 }] }] }] } }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

let root: Root | null = null
beforeEach(() => {
  calls.length = 0
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) })
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

const settle = () => act(async () => void (await new Promise(r => setTimeout(r, 0))))

async function mount(extra: Record<string, unknown> = {}) {
  const path = '../src/renderer/src/components/ProjectsPane.tsx'
  const { ProjectsPane } = (await import(/* @vite-ignore */ path)) as { ProjectsPane: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(ProjectsPane as never, {
        profile: null,
        connected: true,
        selectedId: null,
        onSelect: () => {},
        onNewChat: () => {},
        onClose: () => {},
        ...extra
      } as never)
    )
  )
  await settle()
  return host
}

describe('the Projects view under All (desktop#1165)', () => {
  it('never assigns an unscoped remote project to the only visible bot', async () => {
    const host = await mount({ host: 'https://remote.example', profiles: [{ name: 'atlas', title: 'Atlas' }] })
    act(() => host.querySelector<HTMLElement>('.project-row')!.click())
    await settle()
    expect(calls.find(c => c.method === 'projects.project_sessions')?.params).toEqual({ project_id: 'p_site' })
    expect(host.textContent).not.toContain('Project Knowledge')
  })

  it('stages the selected remote folder and RPC profile even for duplicate IDs under All', async () => {
    const { projectKnowledgeKey, saveProjectKnowledge } = await import('../src/renderer/src/state/projectKnowledge')
    const dashboard = 'https://remote.example'
    const onNewChat = vi.fn()
    const host = await mount({ host: dashboard, onNewChat, profiles: [{ name: 'default', title: 'Hermes' }, { name: 'atlas', title: 'Atlas' }] })
    for (const name of ['default', 'atlas']) {
      saveProjectKnowledge(localStorage, projectKnowledgeKey(dashboard, name, 'p_site', '/work/site')!, name, name + '.md')
    }
    act(() => (host.querySelectorAll('.project-row')[1] as HTMLElement).click())
    await settle()
    const stage = [...host.querySelectorAll('button')].find(button => button.textContent === 'New chat with context')
    act(() => stage!.click())
    expect(onNewChat).toHaveBeenCalledExactlyOnceWith('/work/site', expect.objectContaining({ id: 'p_site' }),
      { profile: 'atlas', text: expect.stringContaining('atlas.md') })
    expect(onNewChat.mock.calls[0]![2].text).not.toContain('default.md')
  })

  it('lists every profile’s projects, each with its profile on a line below the project', async () => {
    const host = await mount({ profile: null, profiles: [{ name: 'default', title: 'Hermes' }, { name: 'atlas', title: 'Atlas' }] })
    const rows = [...host.querySelectorAll('.project-row')]
    // In the list's order (Recent), one folder's rows together in the profiles' order.
    expect(rows.map(r => r.querySelector('.row-title')?.textContent)).toEqual(['Site', 'Site', 'Scratch', 'Scratch'])
    // A line of its own, after the row's title line, not a chip beside the title.
    expect(rows.map(r => r.querySelector(':scope > .project-row-profile')?.textContent)).toEqual(['Hermes', 'Atlas', 'Hermes', 'Atlas'])
    expect(rows[0]!.querySelector('.row-title .project-profile')).toBeNull()
    expect(rows[0]!.children[1]?.className).toContain('project-row-profile')
    expect(calls.filter(c => c.method === 'projects.tree').map(c => c.params.profile)).toEqual(['default', 'atlas'])
  })

  it('names no profile on a row when one profile is chosen', async () => {
    const host = await mount({ profile: 'atlas', profiles: [{ name: 'default', title: 'Hermes' }, { name: 'atlas', title: 'Atlas' }] })
    expect(host.querySelectorAll('.project-row')).toHaveLength(2)
    expect(host.querySelector('.project-row-profile')).toBeNull()
  })

  it('opens an All project in its own profile and names the profile on its page', async () => {
    const host = await mount({ profile: null, profiles: [{ name: 'default', title: 'Hermes' }, { name: 'atlas', title: 'Atlas' }] })
    calls.length = 0
    act(() => void (host.querySelectorAll('.project-row')[1] as HTMLElement).click())
    await settle()
    expect(calls.find(c => c.method === 'projects.project_sessions')?.params).toEqual({ project_id: 'p_site', profile: 'atlas' })
    expect(host.querySelector('.project-meta .project-profile')?.textContent).toBe('Atlas')
  })
})
