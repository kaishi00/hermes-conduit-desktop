// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

const focus = vi.fn()
const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args) },
  GatewayError: class extends Error {}
}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    loadAddon() {}
    open() {}
    write() {}
    hasSelection() { return false }
    focus() { focus() }
    dispose() {}
    onData() {
      return { dispose() {} }
    }
    onResize() {
      return { dispose() {} }
    }
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))

let opened: string[] = []
let closed: string[] = []
beforeEach(() => {
  focus.mockClear()
  http.mockReset()
  opened = []
  closed = []
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  ;(window as unknown as { conduit: unknown }).conduit = {
    platform: 'darwin',
    liveOpen: async (_kind: string, query: string) => {
      opened.push(query)
      return { ok: true, id: `socket-${opened.length}` }
    },
    liveClose: (id: string) => closed.push(id),
    liveSend: () => {},
    onLive: () => () => {}
  }
})

const row = (id: string) => ({ id, root: '/r', title: id, end: 0 })
const list = (...ids: string[]) => ({ available: true, terminals: ids.map(row) })

async function mount(code = false) {
  const path = '../src/renderer/src/components/TerminalDrawer.tsx'
  const { TerminalDrawer } = (await import(/* @vite-ignore */ path)) as { TerminalDrawer: (props: unknown) => null }
  const panePath = '../src/renderer/src/components/KeptPane.tsx'
  const { KeptPane } = (await import(/* @vite-ignore */ panePath)) as { KeptPane: (props: { away: boolean; children: React.ReactNode }) => null }
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (code: boolean, folded = false, away = false) => {
    const children = createElement(TerminalDrawer as never, { root: '/r', profile: 'dev', code, onFold: () => {}, folded, shells: true, steps: [], at: null, botTurn: 0 })
    act(() => root.render(createElement(KeptPane, { away, children })))
  }
  render(code)
  await settle()
  return { host, root, render }
}

const tabs = (host: HTMLElement) => host.querySelectorAll('.xterm-host, [data-terminal]').length
const buttons = (host: HTMLElement, label: string) => [...host.querySelectorAll('button')].filter(b => b.textContent === label)

describe('Code and the Workbench share the terminal drawer', () => {
  it('only starts a shell on request in the selected folder and profile, and keeps its client when changing views', async () => {
    http.mockResolvedValueOnce(list()).mockResolvedValueOnce({ terminal: row('dev-shell') })
    const { host, root, render } = await mount(true)
    expect(http.mock.calls).toEqual([['GET', '/api/plugins/conduit_push/terminals?root=%2Fr&profile=dev']])
    expect(host.textContent).not.toContain('Bot’s Commands')
    expect(host.querySelector('.git-icon')).toBeNull()
    act(() => buttons(host, 'New Terminal')[0]!.click())
    await settle()
    expect(http.mock.calls[1]).toEqual(['POST', '/api/plugins/conduit_push/terminals?profile=dev', { root: '/r', cols: 100, rows: 24 }])
    expect(opened).toEqual([{ id: 'dev-shell', profile: 'dev', since: '0' }])
    const client = host.querySelector('.bench-terminal')
    expect(client).not.toBeNull()
    render(false, true)
    expect(host.textContent).toContain('Bot’s Commands')
    expect(host.querySelector('.bench-drawer-body')?.hasAttribute('hidden')).toBe(true)
    render(true)
    expect(host.querySelector('.bench-terminal:not([hidden])')).toBe(client)
    expect(closed).toEqual([])
    expect(opened).toHaveLength(1)
    act(() => root.unmount())
    expect(closed).toEqual(['socket-1'])
    expect(http).toHaveBeenCalledTimes(2)
  })

  it('reopens the socket and replays from the start when the Workbench unmounts and mounts again', async () => {
    http.mockResolvedValueOnce(list()).mockResolvedValueOnce({ terminal: row('dev-shell') })
    const first = await mount(true)
    act(() => buttons(first.host, 'New Terminal')[0]!.click())
    await settle()
    expect(opened).toEqual([{ id: 'dev-shell', profile: 'dev', since: '0' }])
    // Leaving Code for Chats with the bench closed unmounts the Workbench: its socket closes.
    act(() => first.root.unmount())
    expect(closed).toEqual(['socket-1'])
    // Coming back mounts a fresh Workbench: its terminal opens a new socket that replays from the start.
    http.mockResolvedValue(list('dev-shell'))
    const second = await mount(true)
    await settle()
    expect(opened).toEqual([
      { id: 'dev-shell', profile: 'dev', since: '0' },
      { id: 'dev-shell', profile: 'dev', since: '0' }
    ])
    act(() => second.root.unmount())
    expect(closed).toEqual(['socket-1', 'socket-2'])
  })

  it('focuses the shell again on return from another section without reopening the socket', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    try {
      http.mockResolvedValue(list('one'))
      const { root, render } = await mount(true)
      vi.advanceTimersByTime(32)
      expect(focus).toHaveBeenCalledTimes(1)
      render(true, false, true)
      vi.advanceTimersByTime(32)
      expect(focus).toHaveBeenCalledTimes(1)
      render(true)
      vi.advanceTimersByTime(32)
      expect(focus).toHaveBeenCalledTimes(2)
      expect(opened).toHaveLength(1)
      act(() => root.unmount())
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the host refusal without a start button or a connection', async () => {
    http.mockResolvedValue({ available: false, reason: 'Terminals disabled', terminals: [] })
    const { host, root } = await mount(true)
    expect(host.textContent).toContain('Terminals disabled')
    expect(host.querySelector('button')).toBeNull()
    expect(opened).toEqual([])
    act(() => root.unmount())
  })
})

describe('the terminal drawer when a list read fails (issue 681)', () => {
  it('keeps the terminals it has, says so, and reads again on Try Again', async () => {
    http.mockImplementation(async (method: string) => (method === 'GET' ? list('a', 'b', 'c') : {}))
    const { host, root } = await mount()
    const views = () => host.querySelectorAll('.bench-drawer-body > :not(.bench-note):not(.bench-empty)').length
    const before = views()
    expect(opened.length).toBe(3)
    // Closing one tab reads the list again, and that read fails (the dashboard restarting).
    http.mockImplementation(async (method: string) => {
      if (method === 'GET') throw new Error('connection lost')
      return {}
    })
    const close = host.querySelectorAll('.ws-tab-close')
    act(() => (close[close.length - 1] as HTMLElement).click())
    await settle()
    expect(views()).toBe(before - 1) // only the closed one went
    expect(closed).toEqual(['socket-3'])
    expect(host.textContent).toContain('connection lost')
    http.mockImplementation(async () => list('a', 'b'))
    act(() => buttons(host, 'Try Again')[0]!.click())
    await settle()
    expect(host.textContent).not.toContain('connection lost')
    expect(closed).toEqual(['socket-3'])
    act(() => root.unmount())
    expect(tabs(host)).toBe(0)
  })

  it('reads again by itself after a failed first read, but not for an older plugin', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      http.mockRejectedValueOnce(new Error('timed out'))
      const { host, root } = await mount()
      expect(opened.length).toBe(0)
      // Said on the only tab there is, with Try Again.
      expect(host.textContent).toContain('timed out')
      expect(buttons(host, 'Try Again').length).toBe(1)
      http.mockResolvedValue(list('a'))
      act(() => vi.advanceTimersByTime(10_000))
      await settle()
      expect(opened.length).toBe(1)
      act(() => root.unmount())

      http.mockReset()
      http.mockRejectedValue(Object.assign(new Error('Not Found'), { code: 404 }))
      const old = await mount()
      const calls = http.mock.calls.length
      act(() => vi.advanceTimersByTime(30_000))
      await settle()
      expect(http.mock.calls.length).toBe(calls)
      act(() => old.root.unmount())
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Code terminal controls', () => {
  const control = (host: HTMLElement, name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
  const tabs = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[role=tab]')]
  const panes = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.bench-terminal:not([hidden])')]
  const key = (target: Element, key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    act(() => { target.dispatchEvent(event) })
    return event.defaultPrevented
  }
  async function split(host: HTMLElement, name: string, id: string) {
    http.mockResolvedValueOnce({ terminal: row(id) })
    act(() => control(host, name).click())
    await settle()
  }

  it('renames through the host, retains its socket, and leaves the old name on rejection', async () => {
    http.mockResolvedValueOnce(list('one'))
    const { host, root } = await mount(true)
    function edit(value: string) {
      act(() => { tabs(host)[0]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
      const input = host.querySelector<HTMLInputElement>('input[aria-label=Rename]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      return input
    }
    const long = '🪴'.repeat(85)
    http.mockResolvedValueOnce({ terminal: { ...row('one'), title: 'shared' } })
    expect(edit(long).value).toBe('🪴'.repeat(80))
    act(() => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
    expect(http.mock.calls[1]).toEqual(['POST', '/api/plugins/conduit_push/terminals/rename?profile=dev', { id: 'one', title: '🪴'.repeat(80) }])
    expect(tabs(host)[0]!.textContent).toBe('shared')
    http.mockRejectedValueOnce(new Error('denied'))
    edit('rejected')
    act(() => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
    expect(host.textContent).toContain('denied')
    key(host.querySelector('input')!, 'Escape')
    expect(tabs(host)[0]!.textContent).toBe('shared')
    expect(opened).toHaveLength(1)
    expect(closed).toHaveLength(0)
    act(() => root.unmount())
  })

  it('keeps a surviving sibling focused, resizes a collapsed split and never opens duplicate clients', async () => {
    http.mockResolvedValueOnce(list('one'))
    const { host, root } = await mount(true)
    await split(host, 'Split right', 'two')
    await split(host, 'Split below', 'three')
    expect(panes(host)).toHaveLength(3)
    expect(host.querySelectorAll('[role=separator]')).toHaveLength(2)
    act(() => control(host, 'Zoom pane').click())
    expect(panes(host)).toHaveLength(1)
    act(() => control(host, 'Restore panes').click())
    await split(host, 'New Terminal', 'unrelated')
    act(() => tabs(host)[2]!.click())
    expect(panes(host)).toHaveLength(3)
    act(() => host.querySelectorAll<HTMLButtonElement>('.ws-tab-close')[2]!.click())
    expect(http.mock.calls.every(call => call[0] !== 'DELETE')).toBe(true)
    http.mockResolvedValueOnce({}).mockResolvedValueOnce(list('one', 'two', 'unrelated'))
    act(() => buttons(host, 'End terminal')[0]!.click())
    await settle()
    expect(http.mock.calls.at(-2)).toEqual(['DELETE', '/api/plugins/conduit_push/terminals?id=three&profile=dev'])
    expect(panes(host)).toHaveLength(2)
    const divider = host.querySelector('[role=separator]')!
    key(divider, 'ArrowRight')
    expect(divider.getAttribute('aria-valuenow')).toBe('55')
    expect(panes(host)[0]!.style.width).toContain('55')
    expect(opened).toHaveLength(4)
    expect(closed).toEqual(['socket-3'])
    act(() => root.unmount())
  })

  it('never redirects an open close, paste or rename to a different pane', async () => {
    http.mockResolvedValueOnce(list('one'))
    const { host, root } = await mount(true)
    await split(host, 'Split right', 'two')
    function switchPane(at: number) {
      act(() => { panes(host)[at]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    }
    act(() => host.querySelectorAll<HTMLButtonElement>('.ws-tab-close')[1]!.click())
    expect(host.querySelector('[role=alertdialog]')).not.toBeNull()
    switchPane(0)
    expect(host.querySelector('[role=alertdialog]')).toBeNull()
    key(tabs(host)[0]!, 'F2')
    expect(host.querySelector('input[aria-label=Rename]')).not.toBeNull()
    switchPane(1)
    expect(host.querySelector('input')).toBeNull()
    act(() => control(host, 'Terminal actions').click())
    act(() => buttons(host, 'Paste')[0]!.click())
    expect(host.querySelector('input[aria-label=Paste]')).not.toBeNull()
    switchPane(0)
    expect(host.querySelector('input')).toBeNull()
    expect(http).toHaveBeenCalledTimes(2)
    expect(closed).toHaveLength(0)
    act(() => root.unmount())
  })

  it('routes native Find locally, leaves shell Ctrl+D alone, and disables shortcuts when hidden', async () => {
    http.mockResolvedValueOnce(list('one'))
    const { host, root, render } = await mount(true)
    const shell = panes(host)[0]!
    const drawer = host.querySelector('.bench-drawer')!
    const find = () => drawer.dispatchEvent(new CustomEvent('terminal-menu', { detail: 'search', cancelable: true }))
    act(() => { expect(find()).toBe(false) })
    expect(host.querySelector('input[type=search]')).not.toBeNull()
    key(host.querySelector('input')!, 'Escape')
    expect(key(shell, 'd', { ctrlKey: true })).toBe(false)
    expect(http).toHaveBeenCalledTimes(1)
    render(true, false, true)
    expect(find()).toBe(true)
    expect(key(shell, 'd', { metaKey: true })).toBe(false)
    render(true)
    http.mockResolvedValueOnce({ terminal: row('two') })
    expect(key(shell, 'd', { metaKey: true })).toBe(true)
    await settle()
    expect(panes(host)).toHaveLength(2)
    act(() => root.unmount())
  })
})
