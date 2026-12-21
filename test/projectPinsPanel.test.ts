// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tell = vi.hoisted(() => vi.fn())
vi.mock('../src/renderer/src/state/dialogs', () => ({ tell }))

const posts: { path: string; body: Record<string, unknown> }[] = []
let capabilities = ['project-pins']
let capabilityFailures = 0
let items: unknown[] = []
let pendingPost: Promise<void> | undefined
let read: (() => Promise<{ ok: true; items: unknown[] }>) | undefined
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
        await pendingPost
        return { ok: true }
      }
      return read ? read() : { ok: true, items }
    },
    rpc: async () => ({})
  },
  GatewayError: class extends Error {}
}))

let root: Root | null = null
beforeEach(() => {
  tell.mockClear()
  posts.length = 0
  capabilities = ['project-pins']
  capabilityFailures = 0
  pendingPost = undefined
  read = undefined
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

  it.each(['/src/game', '/src/other'])('refreshes only the original board after a POST survives reconnect to %s', async folder => {
    const host = await mount()
    const path = '../src/renderer/src/components/ProjectPins.tsx'
    const { ProjectPins } = await import(/* @vite-ignore */ path)
    let finish!: () => void
    pendingPost = new Promise<void>(resolve => { finish = resolve })
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')] })
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
    expect(posts).toHaveLength(1)
    for (const connected of [false, true]) {
      act(() => root!.render(createElement(ProjectPins, { folder, profile: 'work', connected })))
      await settle()
      await settle()
    }
    expect(host.textContent).toContain('This week')
    read = vi.fn().mockResolvedValue({ ok: true, items: [...items, { id: 'abc123', kind: 'file', title: 'a.txt' }] })
    await act(async () => finish())
    expect(read).toHaveBeenCalledTimes(folder === '/src/game' ? 1 : 0)
    expect(host.textContent?.includes('a.txt')).toBe(folder === '/src/game')
    if (folder === '/src/game') expect(tell).toHaveBeenCalledWith(expect.stringContaining('b.txt'))
    else expect(tell).not.toHaveBeenCalled()
    expect(posts).toHaveLength(1)
  })

  it('does not replace a newer file list with a late list from the first upload', async () => {
    const host = await mount()
    const old = items
    const a = { id: 'abc123', kind: 'file', title: 'a.txt' }
    const b = { id: 'def456', kind: 'file', title: 'b.txt' }
    let resolveFirst!: (value: { ok: true; items: unknown[] }) => void
    const first = new Promise<{ ok: true; items: unknown[] }>(resolve => { resolveFirst = resolve })
    read = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce({ ok: true, items: [...old, a, b] })
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')] })
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
    expect(posts).toHaveLength(2)
    expect(host.textContent).toContain('b.txt')
    await act(async () => resolveFirst({ ok: true, items: [...old, a] }))
    expect(host.textContent).toContain('b.txt')
  })

  it('ignores a stale list failure after the latest upload refresh succeeds', async () => {
    const host = await mount()
    let failFirst!: (reason: Error) => void
    const first = new Promise<{ ok: true; items: unknown[] }>((_, reject) => { failFirst = reject })
    read = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce({ ok: true, items: [...items,
      { id: 'abc123', kind: 'file', title: 'a.txt' }, { id: 'def456', kind: 'file', title: 'b.txt' }] })
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')] })
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
    await settle()
    expect(posts).toHaveLength(2)
    expect(host.textContent).toContain('b.txt')
    await act(async () => failFirst(new Error('stale list failure')))
    expect(host.textContent).not.toContain('stale list failure')
  })

  it.each([true, false])('keeps Save disabled across reconnect until the write settles (success: %s)', async success => {
    const host = await mount()
    const path = '../src/renderer/src/components/ProjectPins.tsx'
    const { ProjectPins } = await import(/* @vite-ignore */ path)
    act(() => (host.querySelector('.project-pin') as HTMLButtonElement).click())
    const text = host.querySelector('textarea')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'New lighting')
      text.dispatchEvent(new Event('input', { bubbles: true }))
    })
    let finish!: () => void
    pendingPost = new Promise<void>((resolve, reject) => {
      finish = () => success ? resolve() : reject(new Error('write failed'))
    })
    act(() => host.querySelector<HTMLFormElement>('.project-pin-editor')!.requestSubmit())
    for (const connected of [false, true]) {
      act(() => root!.render(createElement(ProjectPins, { folder: '/src/game', profile: 'work', connected })))
      await settle()
      await settle()
    }
    expect(host.querySelector('textarea')!.value).toBe('New lighting')
    expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true)
    await act(async () => finish())
    if (success) {
      expect(host.querySelector('.project-pin-editor')).toBeNull()
    } else {
      expect(tell).toHaveBeenCalledWith(expect.stringContaining('write failed'))
      expect(host.querySelector('textarea')!.value).toBe('New lighting')
      expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false)
      act(() => host.querySelector<HTMLButtonElement>('button.secondary')!.click())
    }
    expect(posts).toHaveLength(1)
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
