// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const posts: { path: string; body: Record<string, unknown> }[] = []
let capabilities = ['project-pins']
let capabilityFailures = 0
let items: unknown[] = []
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (method: string, path: string, body?: Record<string, unknown>) => {
      if (path.startsWith('/api/plugins/conduit_push/capabilities')) {
        if (capabilityFailures > 0) {
          capabilityFailures--
          throw new Error('timed out')
        }
        return { version: '0.302.0', capabilities }
      }
      if (method === 'POST') {
        posts.push({ path, body: body ?? {} })
        return { ok: true }
      }
      return { ok: true, items }
    },
    rpc: async () => ({})
  },
  GatewayError: class extends Error {}
}))

let root: Root | null = null
beforeEach(() => {
  posts.length = 0
  capabilities = ['project-pins']
  capabilityFailures = 0
  items = [
    { id: 'a1b2c3', kind: 'note', title: 'This week', text: 'Shadows only', updated_at: 5 },
    { id: 'd4e5f6', kind: 'link', title: 'Spec', url: 'https://example.com/spec', line: 'the render spec' }
  ]
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

const settle = () => act(async () => void (await new Promise(r => setTimeout(r, 0))))

async function mount() {
  const path = '../src/renderer/src/components/ProjectPins.tsx'
  const { ProjectPins } = (await import(/* @vite-ignore */ path)) as { ProjectPins: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(createElement(ProjectPins as never, { folder: '/src/game', profile: 'work', connected: true } as never)))
  await settle()
  await settle()
  return host
}

describe('ProjectPins', () => {
  it('asks the plugin again when an ask couldn’t tell', async () => {
    const later: (() => void)[] = []
    const real = window.setTimeout.bind(window)
    const spy = vi.spyOn(window, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      if ((ms ?? 0) >= 5_000) {
        later.push(run)
        return 0
      }
      return real(run, ms)
    }) as never)
    try {
      capabilityFailures = 1
      const host = await mount()
      expect(host.querySelector('.project-pins')).toBeNull()
      expect(later).toHaveLength(1)
      later[0]()
      await settle()
      await settle()
      expect(host.querySelectorAll('.project-pin')).toHaveLength(2)
    } finally {
      spy.mockRestore()
    }
  })

  it('lists the board with each item’s words', async () => {
    const host = await mount()
    const rows = [...host.querySelectorAll('.project-pin')].map(row => row.textContent)
    expect(rows).toEqual(['This weekShadows only', 'Specthe render spec'])
  })

  it('draws nothing on a plugin without the pinboard', async () => {
    capabilities = []
    const host = await mount()
    expect(host.querySelector('.project-pins')).toBeNull()
  })

  it('saves an edited note with the version it was read at', async () => {
    const host = await mount()
    act(() => (host.querySelector('.project-pin') as HTMLButtonElement).click())
    const text = document.querySelector('.project-pin-editor textarea') as HTMLTextAreaElement
    expect(text.value).toBe('Shadows only')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(text, 'Lighting now')
      text.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      ;(document.querySelector('.project-pin-editor') as HTMLFormElement).requestSubmit()
    })
    await settle()
    expect(posts).toEqual([
      {
        path: '/api/plugins/conduit_push/project-pins/edit?profile=work',
        body: { folder: '/src/game', id: 'a1b2c3', expected_updated_at: 5, title: 'This week', text: 'Lighting now' }
      }
    ])
  })
})
