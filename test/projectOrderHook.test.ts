// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { movingProject, useProjectOrder } from '../src/renderer/src/state/projectOrder'
import type { Project } from '../src/renderer/src/state/projects'

const project = (id: string, path: string, lastActive: number): Project => ({ id, title: id, path, lastActive, isHome: false, isAuto: false, count: 0, previews: [] })
const shown = [project('a', '/a', 4), project('b', '/b', 3), project('c', '/c', 2), project('d', '/d', 1)]

it('two moves in one turn both land, each from the order the one before it left', async () => {
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) })
  localStorage.clear()
  const sent: unknown[] = []
  const http = async (method: string, _path: string, body?: unknown) => {
    if (method === 'PUT') sent.push(body)
    return {}
  }
  let hook: ReturnType<typeof useProjectOrder> | null = null
  const identities = new Set<unknown>()
  const Probe = () => {
    hook = useProjectOrder('', false, http)
    identities.add(hook.change)
    return null
  }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Probe)))
  act(() => {
    // Both closed over the same render, as a menu item and a drop would.
    hook!.change(current => movingProject(current, shown[3]!, -1, shown))
    hook!.change(current => movingProject(current, shown[0]!, 1, shown))
  })
  expect(hook!.order).toEqual({ sort: 'custom', order: ['/b', '/d', '/a', '/c'] })
  expect(identities.size).toBe(1)
  expect(sent).toHaveLength(2)
  act(() => root.unmount())
})
