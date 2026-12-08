// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import type { LiveSocketEvent } from '../src/shared/ipc'

const mock = vi.hoisted(() => ({ http: vi.fn(), typed: (_data: string) => {}, writes: [] as Uint8Array[] }))
vi.mock('../src/renderer/src/gateway', () => ({ shownHostHttp: (host: string) => (...args: unknown[]) => mock.http(host, ...args), gateway: { http: vi.fn().mockResolvedValue({ available: true, terminals: [] }) } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 24; options = { disableStdin: true }
  loadAddon() {} open() {} focus() {} dispose() {}
  write(bytes: Uint8Array, cb?: () => void) { mock.writes.push(bytes); cb?.() }
  onData(cb: (data: string) => void) { mock.typed = cb; return { dispose() {} } }
  onResize() { return { dispose() {} } }
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
// UI files are imported dynamically, as in the drawer tests: node's test tsconfig has no JSX.
const sessionModule = '../src/renderer/src/components/ExistingSession'
const drawerModule = '../src/renderer/src/components/TerminalDrawer'
const { ExistingSession } = await import(/* @vite-ignore */ sessionModule)
const { TerminalDrawer } = await import(/* @vite-ignore */ drawerModule)

const session = { id: 'opaque', name: '<script>dev</script>', windows: 1, attached: 1 }
const listed = { ok: true, available: true, sessions: [session] }
let listener: (event: LiveSocketEvent) => void
const send = vi.fn(), close = vi.fn(), open = vi.fn()
beforeEach(() => {
  mock.http.mockReset(); mock.http.mockResolvedValue(listed); mock.writes = []
  send.mockReset(); close.mockReset(); open.mockReset().mockResolvedValue({ ok: true, id: 's1' })
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} }
  ;(window as unknown as { conduit: unknown }).conduit = { liveOpen: open, liveSend: send, liveClose: close, onLive: (cb: typeof listener) => { listener = cb; return () => {} } }
})
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find(b => b.textContent === text)!
const click = async (host: HTMLElement, text: string) => { act(() => button(host, text).click()); await settle() }
const frame = async (value: unknown) => { act(() => listener({ id: 's1', type: 'message', data: JSON.stringify(value) })); await settle() }
async function mount() {
  const host = document.createElement('div'), root = createRoot(host)
  act(() => root.render(createElement(ExistingSession, { host: 'https://host.test', profile: 'work' })))
  await settle()
  return { host, root }
}
async function attach() {
  const mounted = await mount()
  await click(mounted.host, session.name)
  await frame({ type: 'hello', session, mode: 'view' })
  return mounted
}

describe('existing terminal session drawer', () => {
  it('pins discovery/socket to the paired host/profile and renders session names as text', async () => {
    const { host, root } = await attach()
    expect(mock.http).toHaveBeenCalledWith('https://host.test', 'GET', expect.stringContaining('profile=work'))
    expect(open).toHaveBeenCalledWith(expect.stringContaining('/attach/socket'), { id: 'opaque', cols: '80', rows: '24', profile: 'work' }, 'https://host.test')
    expect(host.querySelector('script')).toBeNull()
    expect(host.textContent).toContain('Read-only')
    act(() => mock.typed('rm -rf /'))
    expect(send.mock.calls.filter(c => JSON.parse(c[1]).type === 'input')).toHaveLength(0)
    act(() => root.unmount())
  })
  it('requires a control ack; Release blocks a delayed grant and never replays input', async () => {
    const { host, root } = await attach()
    await click(host, 'Take keyboard control')
    act(() => mock.typed('before'))
    expect(send.mock.calls.filter(c => JSON.parse(c[1]).type === 'input')).toHaveLength(0)
    await frame({ type: 'control', mode: 'control' })
    act(() => mock.typed('literal\r'))
    expect(send).toHaveBeenCalledWith('s1', JSON.stringify({ type: 'input', data: 'literal\r' }))
    await click(host, 'Release keyboard control')
    await frame({ type: 'control', mode: 'control' })
    send.mockClear()
    act(() => mock.typed('late'))
    expect(send).not.toHaveBeenCalled()
    act(() => root.unmount())
  })
  it('only takes over after a busy response and explicit confirmation', async () => {
    const { host, root } = await attach()
    await click(host, 'Take keyboard control')
    expect(send).toHaveBeenCalledWith('s1', JSON.stringify({ type: 'control', action: 'take', takeover: false }))
    await frame({ type: 'error', code: 'busy', message: 'Busy' })
    expect(host.textContent).toContain('Take over its keyboard control?')
    await click(host, 'Confirm takeover')
    expect(send).toHaveBeenCalledWith('s1', JSON.stringify({ type: 'control', action: 'take', takeover: true }))
    act(() => root.unmount())
  })
  it('demotion immediately stops input; detach never calls DELETE', async () => {
    const { host, root } = await attach()
    await click(host, 'Take keyboard control')
    await frame({ type: 'control', mode: 'control' })
    await frame({ type: 'control', mode: 'view' })
    send.mockClear(); act(() => mock.typed('no'))
    expect(send).not.toHaveBeenCalled()
    await click(host, 'Detach')
    expect(close).toHaveBeenCalledWith('s1')
    expect(mock.http.mock.calls.every(c => c[1] === 'GET')).toBe(true)
    act(() => root.unmount())
  })
  it('backgrounding detaches, and returning opens fresh viewer state', async () => {
    const { host, root } = await attach()
    await click(host, 'Take keyboard control'); await frame({ type: 'control', mode: 'control' })
    act(() => window.dispatchEvent(new Event('blur'))); await settle()
    expect(close).toHaveBeenCalledWith('s1')
    send.mockClear(); act(() => mock.typed('no'))
    expect(send).not.toHaveBeenCalled()
    await click(host, session.name); await frame({ type: 'hello', session, mode: 'view' })
    expect(host.textContent).toContain('Read-only')
    act(() => root.unmount())
  })
  it('closes an in-flight socket that resolves after leaving', async () => {
    let resolve!: (raw: unknown) => void
    open.mockImplementation(() => new Promise(r => { resolve = r }))
    const { host, root } = await mount(); await click(host, session.name)
    act(() => root.unmount()); resolve({ ok: true, id: 'late' }); await settle()
    expect(close).toHaveBeenCalledWith('late')
  })
  it('discards a stale list response after unmount', async () => {
    let resolve!: (raw: unknown) => void
    mock.http.mockImplementation(() => new Promise(r => { resolve = r }))
    const { root } = await mount(); act(() => root.unmount()); resolve(listed); await settle()
    expect(open).not.toHaveBeenCalled()
  })
  it('hides co-code without the capability and preserves existing shell controls', async () => {
    const host = document.createElement('div'), root = createRoot(host)
    const props = { root: '/r', host: 'https://host.test', profile: 'work', onFold: () => {}, folded: false, shells: false, steps: [], at: null, botTurn: 0 }
    act(() => root.render(createElement(TerminalDrawer, props))); await settle()
    expect(host.textContent).not.toContain('Co-code')
    act(() => root.render(createElement(TerminalDrawer, { ...props, attach: true }))); await settle()
    expect(host.textContent).toContain('Co-code')
    await click(host, 'Existing session'); await click(host, session.name)
    act(() => root.render(createElement(TerminalDrawer, { ...props, attach: true, folded: true }))); await settle()
    expect(close).toHaveBeenCalledWith('s1')
    act(() => root.unmount())
  })
})
