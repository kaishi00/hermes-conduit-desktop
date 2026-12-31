// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderHook, settle } from './hookHarness'
import { useBots } from '../src/renderer/src/state/useBots'

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { rpc: vi.fn(), http: vi.fn().mockResolvedValue({}) },
  shownHostRpc: (host: string) => (...args: unknown[]) => rpc(host, ...args)
}))
const roster = (name: string) => ({ profiles: [{ name }, { name: 'same' }] })
const delayed = () => {
  let resolve!: (result: ReturnType<typeof roster>) => void
  const promise = new Promise<ReturnType<typeof roster>>(done => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => {
  rpc.mockReset()
  ;(window as unknown as { conduit: unknown }).conduit = { onEvent: () => () => {} }
})
describe('Code bot selection ownership', () => {
  it('verifies new sign-in before offering its bots and ignores an older account response', async () => {
    const late = delayed()
    rpc.mockReturnValueOnce(late.promise).mockResolvedValueOnce(roster('B'))
    const a = {}, b = {}
    const hook = renderHook(({ owner }: { owner: object }) => useBots(true, 'host', { owner }), { owner: a })
    expect(hook.result().verifiedBots).toBeNull()
    hook.rerender({ owner: b })
    await settle()
    expect(hook.result().verifiedBots?.map(b => b.name)).toEqual(['B', 'same'])
    await act(async () => late.resolve(roster('A')))
    expect(hook.result().verifiedBots?.map(b => b.name)).toEqual(['B', 'same'])
    expect(rpc.mock.calls.map(x => x.slice(0, 2))).toEqual([['host', 'profiles.list'], ['host', 'profiles.list']])
    hook.unmount()
  })
  it('does not let a superseded same-owner roster response restore a removed bot', async () => {
    const late = delayed()
    rpc.mockResolvedValueOnce(roster('A')).mockReturnValueOnce(late.promise).mockResolvedValueOnce(roster('B'))
    const owner = {}
    const hook = renderHook(() => useBots(true, 'host', { owner }), undefined)
    await settle()
    act(() => { void hook.result().refresh(); void hook.result().refresh() })
    await settle()
    await act(async () => late.resolve(roster('A')))
    expect(hook.result().verifiedBots?.map(b => b.name)).toEqual(['B', 'same'])
    hook.unmount()
  })
  it('does not offer the old roster after a new dashboard fails to load', async () => {
    rpc.mockResolvedValueOnce(roster('A')).mockRejectedValueOnce(new Error('offline'))
    const hook = renderHook(({ owner, host }: { owner: object; host: string }) => useBots(true, host, { owner }), { owner: {}, host: 'A' })
    await settle()
    hook.rerender({ owner: {}, host: 'B' })
    await settle()
    expect(hook.result().verifiedBots).toBeNull()
    expect(hook.result().error).toBe('offline')
    hook.unmount()
  })
  it('keeps the ordinary chat Workbench key unchanged across a roster removal', async () => {
    const path = '../src/renderer/src/components/CodeBotPicker.tsx'
    const { codePanelKey } = await import(/* @vite-ignore */ path)
    const key = codePanelKey(undefined, true, 'dev', false)
    expect(codePanelKey(key, false, 'dev', true)).toBe(key)
    expect(codePanelKey(key, true, 'dev', false)).toBe(key)
    expect(codePanelKey(key, true, 'dev', true)).not.toBe(key)
    expect(codePanelKey(key, true, 'research', false)).not.toBe(key)
    expect(codePanelKey(key, false, undefined, false)).toBe(key)
  })
  it('disables switching during reconnect until the current connection confirms the roster', async () => {
    const late = delayed()
    const current = delayed()
    rpc.mockResolvedValueOnce(roster('A')).mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise)
    const owner = {}
    const hook = renderHook(({ connected }: { connected: boolean }) => useBots(connected, 'host', { owner }), { connected: true })
    await settle()
    expect(hook.result().verifiedCurrent).toBe(true)
    act(() => { void hook.result().refresh() })
    hook.rerender({ connected: false })
    expect(hook.result().verifiedCurrent).toBe(false)
    hook.rerender({ connected: true })
    expect(hook.result().verifiedCurrent).toBe(false)
    await act(async () => late.resolve(roster('old')))
    expect(hook.result().verifiedBots?.map(b => b.name)).toEqual(['A', 'same'])
    expect(hook.result().verifiedCurrent).toBe(false)
    await act(async () => current.resolve(roster('B')))
    expect(hook.result().verifiedBots?.map(b => b.name)).toEqual(['B', 'same'])
    expect(hook.result().verifiedCurrent).toBe(true)
    hook.unmount()
  })
  it('opens the real profile selector and refuses disconnected and removed choices', async () => {
    const path = '../src/renderer/src/components/CodeBotPicker.tsx'
    const { CodeBotPicker } = await import(/* @vite-ignore */ path)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onPick = vi.fn()
    const bots = [{ name: 'dev', title: 'Development' }, { name: 'research', title: 'Research' }]
    const draw = (profile: string, connected: boolean) => act(() => root.render(createElement(CodeBotPicker, { bots, profile, connected, onPick })))
    draw('dev', true)
    expect(host.querySelector('button')?.textContent).toContain('Development')
    act(() => host.querySelector('button')!.click())
    const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'))
    expect(options().map(o => o.textContent)).toEqual(['Development', 'Research'])
    act(() => options()[1].click())
    expect(onPick.mock.calls).toEqual([['research']])
    draw('removed', true)
    act(() => host.querySelector('button')!.click())
    expect(options().find(o => o.textContent === 'removed')?.disabled).toBe(true)
    act(() => options().find(o => o.textContent === 'removed')!.click())
    expect(onPick).toHaveBeenCalledTimes(1)
    draw('research', false)
    expect(host.querySelector('button')?.disabled).toBe(true)
    act(() => root.unmount())
    host.remove()
  })
  it('routes both Code entry points through a sign-in-scoped selector and refuses removed profiles', () => {
    const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
    expect(app).toMatch(/codeProfileChoice\?\.owner === windowChoices/)
    expect(app).toContain('const codeRoster = roster.verifiedBots')
    expect(app).toContain('!codeProfileGone ? (\n            <CodeTerminalResume')
    expect(app).toContain('codeMatchesChat && !codeProfileGone')
    expect(app).toContain('codeProfileControl={codeRoot ? codeProfileControl : undefined}')
    expect(app).toContain('codeProfileControl={codeProfileControl}')
    expect(app).toContain('profile={codeProfile}')
    expect(app).toContain("codePanelKey(codePanel.current, section === 'code'")
    expect(app).toContain('key={codePanel.current}')
    expect(app).toContain('connected={connected && roster.verifiedCurrent}')
  })
})
