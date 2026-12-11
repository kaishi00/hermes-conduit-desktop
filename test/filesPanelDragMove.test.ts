// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

// The folders and files the panel lists, and the changes it posts.
const calls: { method: string; path: string; body: unknown }[] = []
type Row = { name: string; path: string; isDirectory?: boolean }
const baseline: Record<string, Row[]> = {
  '/r': [
    { name: 'docs', path: '/r/docs', isDirectory: true },
    { name: 'archive', path: '/r/archive', isDirectory: true },
    { name: 'notes.md', path: '/r/notes.md' }
  ],
  '/r/docs': [
    { name: 'inner', path: '/r/docs/inner', isDirectory: true },
    { name: 'draft.md', path: '/r/docs/draft.md' }
  ],
  '/r/archive': []
}
let listings: Record<string, Row[]> = baseline

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body })
      const url = new URL(path, 'http://x')
      if (url.pathname.endsWith('/list')) return { entries: listings[url.searchParams.get('path') ?? ''] ?? [] }
      if (url.pathname.endsWith('/read-text')) {
        return { path: url.searchParams.get('path'), text: 'notes', binary: false, truncated: false, language: 'markdown' }
      }
      if (url.pathname.endsWith('/move')) {
        // The host moves the row: the folder it left lists without it, the one it went to with it.
        const moving = body as { path?: string; to?: string; name?: string } | undefined
        if (moving?.path && moving.to && moving.name) {
          const parent = moving.path.slice(0, moving.path.lastIndexOf('/')) || '/'
          const entry = (listings[parent] ?? []).find(row => row.path === moving.path) ?? { name: moving.name, path: moving.path }
          listings[parent] = (listings[parent] ?? []).filter(row => row.path !== moving.path)
          const target = moving.to.replace(/\/+$/, '') || '/'
          listings[target] = [...(listings[target] ?? []), { ...entry, name: moving.name, path: `${target === '/' ? '' : target}/${moving.name}` }]
        }
        return { entry: {} }
      }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

beforeEach(() => {
  calls.length = 0
  listings = structuredClone(baseline)
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

/**
 * A DataTransfer as the renderer sees one: `dragover` may read only its
 * types, never the data it carries, so reading stays off until the drop.
 */
function transfer() {
  const data = new Map<string, string>()
  return {
    types: [] as string[],
    dropEffect: 'none',
    reading: false,
    setData(type: string, value: string) {
      if (!data.has(type)) this.types.push(type)
      data.set(type, value)
    },
    getData(type: string) {
      return this.reading ? (data.get(type) ?? '') : ''
    }
  }
}

type Transfer = ReturnType<typeof transfer>

function event(type: string, drag: Transfer) {
  const fired = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: Transfer }
  fired.dataTransfer = drag
  return fired
}

async function draw(extra: Record<string, unknown> = {}) {
  const path = '../src/renderer/src/components/FilesPanel.tsx'
  const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {}, ...extra } as never)
    )
  )
  await settle()
  const row = (name: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('.ws-tree .ws-row')].find(b => b.textContent?.includes(name)) as HTMLButtonElement
  return { host, row }
}

/** Picks a row up, as the pointer does before it reaches a folder. */
function pickUp(carrying: HTMLElement, drag: Transfer) {
  act(() => carrying.dispatchEvent(event('dragstart', drag)))
}

const moves = () => calls.filter(call => call.method === 'POST' && call.path.endsWith('/move'))

describe('a row dragged onto a folder moves it there (desktop issue 1625)', () => {
  it('a file dropped on a folder is moved there, the folder opens on it and its tab follows', async () => {
    const { host, row } = await draw()
    // Open it, then back to the tree: its tab stays, as the phone's does.
    act(() => row('notes.md').click())
    await settle()
    act(() => (host.querySelector('.ws-viewer-head [data-back]') as HTMLButtonElement).click())
    await settle()
    const tabPath = () => host.querySelector('.ws-tab [role="tab"]')?.getAttribute('title')
    expect(tabPath()).toBe('/r/notes.md')

    const drag = transfer()
    pickUp(row('notes.md'), drag)
    act(() => row('docs').dispatchEvent(event('dragover', drag)))
    // Lit while the row is over it, and the drop taken.
    expect(row('docs').className).toContain('ws-drop')
    expect(drag.dropEffect).toBe('move')

    drag.reading = true
    act(() => row('docs').dispatchEvent(event('drop', drag)))
    await settle()

    expect(moves()).toHaveLength(1)
    expect(moves()[0].body).toMatchObject({ root: '/r', path: '/r/notes.md', to: '/r/docs', name: 'notes.md' })
    // The folder it went into reads again and opens on it.
    expect(calls.some(call => call.path.includes('path=%2Fr%2Fdocs'))).toBe(true)
    expect([...host.querySelectorAll('.ws-tree .ws-name')].map(name => name.textContent)).toContain('inner')
    // Its tab follows it there, so a save or a read names the new path.
    expect(tabPath()).toBe('/r/docs/notes.md')
    expect(row('docs').className).not.toContain('ws-drop')
  })

  it('a row dropped on the folder header moves it to the top of the workspace', async () => {
    const { host, row } = await draw()
    act(() => row('docs').click())
    await settle()
    const drag = transfer()
    pickUp(row('inner'), drag)
    const head = host.querySelector('.ws-head') as HTMLElement
    act(() => head.dispatchEvent(event('dragover', drag)))
    expect(head.className).toContain('ws-drop')
    drag.reading = true
    act(() => head.dispatchEvent(event('drop', drag)))
    await settle()
    expect(moves()[0].body).toMatchObject({ root: '/r', path: '/r/docs/inner', to: '/r', name: 'inner' })
  })

  it('never into itself, into a folder inside it, or where it already is', async () => {
    const { host, row } = await draw()
    act(() => row('docs').click())
    await settle()

    // Onto itself.
    const self = transfer()
    pickUp(row('docs'), self)
    act(() => row('docs').dispatchEvent(event('dragover', self)))
    expect(row('docs').className).not.toContain('ws-drop')
    self.reading = true
    act(() => row('docs').dispatchEvent(event('drop', self)))
    await settle()

    // Into a folder inside it.
    const inside = transfer()
    pickUp(row('docs'), inside)
    act(() => row('inner').dispatchEvent(event('dragover', inside)))
    expect(row('inner').className).not.toContain('ws-drop')
    inside.reading = true
    act(() => row('inner').dispatchEvent(event('drop', inside)))
    await settle()

    // Where it already is: notes.md sits in the workspace's top, the header.
    const same = transfer()
    pickUp(row('notes.md'), same)
    const head = host.querySelector('.ws-head') as HTMLElement
    act(() => head.dispatchEvent(event('dragover', same)))
    expect(head.className).not.toContain('ws-drop')
    same.reading = true
    act(() => head.dispatchEvent(event('drop', same)))
    await settle()

    expect(moves()).toHaveLength(0)
  })

  it('a plain path drag, from no row of this window, is no drop target', async () => {
    const flat = transfer()
    flat.setData('text/plain', '/r/notes.md')
    const { row } = await draw()
    act(() => row('docs').dispatchEvent(event('dragover', flat)))
    expect(row('docs').className).not.toContain('ws-drop')
    flat.reading = true
    act(() => row('docs').dispatchEvent(event('drop', flat)))
    await settle()
    expect(moves()).toHaveLength(0)
  })
})

// The phone's explorer is one view; a folder a reply named opens over the
// desktop's tree, and its rows drag and take drops the same way.
it('a row dropped on a folder in the folder a reply named moves there', async () => {
  const { host } = await draw({ reveal: { path: '/r/docs/', id: 1 } })
  await settle()
  const rows = [...host.querySelectorAll<HTMLButtonElement>('.ws-folder .ws-row')]
  const inner = rows.find(row => row.textContent?.includes('inner')) as HTMLButtonElement
  const draft = rows.find(row => row.textContent?.includes('draft.md')) as HTMLButtonElement
  const drag = transfer()
  pickUp(draft, drag)
  act(() => inner.dispatchEvent(event('dragover', drag)))
  expect(inner.className).toContain('ws-drop')
  drag.reading = true
  act(() => inner.dispatchEvent(event('drop', drag)))
  await settle()
  expect(moves()[0].body).toMatchObject({ root: '/r', path: '/r/docs/draft.md', to: '/r/docs/inner', name: 'draft.md' })
  // The folder the reply named lists again, so the row it lost goes rather than
  // lingering under its new path (review finding on the first draft).
  const shown = [...host.querySelectorAll('.ws-folder .ws-row')].map(row => row.textContent ?? '')
  expect(shown.some(text => text.includes('draft.md'))).toBe(false)
  expect(shown.some(text => text.includes('inner'))).toBe(true)
})

it('a folder dropped on a sibling folder moves there', async () => {
  const { row } = await draw()
  const drag = transfer()
  pickUp(row('docs'), drag)
  act(() => row('archive').dispatchEvent(event('dragover', drag)))
  expect(row('archive').className).toContain('ws-drop')
  drag.reading = true
  act(() => row('archive').dispatchEvent(event('drop', drag)))
  await settle()
  expect(moves()).toHaveLength(1)
  expect(moves()[0].body).toMatchObject({ root: '/r', path: '/r/docs', to: '/r/archive', name: 'docs' })
})
