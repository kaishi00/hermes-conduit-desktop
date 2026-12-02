// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

const now = Date.now()
const writer = { id: 'writer-chat', title: 'Writer chat', activeAt: now, pinned: false, profile: 'writer' }
let host: HTMLDivElement
let root: Root | undefined
let saves: unknown[][]
let outcome: string

beforeEach(() => {
  saves = []
  outcome = 'saved'
  const testWindow = window as unknown as { conduit: unknown }
  testWindow.conduit = {
    platform: 'linux',
    httpOutcome: async () => ({ ok: true, result: {} }),
    saveChatExport: async (...args: unknown[]) => (saves.push(args), outcome)
  }
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
  host.remove()
})

const menuItem = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === label)

describe('Export Chat (desktop issue 1069)', () => {
  it("offers Export Chat… in a row's menu, for that row", async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const onExport = vi.fn()
    root = createRoot(host)
    act(() => root!.render(createElement(ChatList as never, {
      rows: [writer], error: null, selectedId: null, runningIds: new Set(), onSelect: () => {}, onNewChat: () => {}, onExport
    } as never)))
    act(() => host.querySelector<HTMLButtonElement>('.row-more')!.click())
    act(() => menuItem('Export Chat…')!.click())
    expect(onExport).toHaveBeenCalledWith(writer)
    expect(menuItem('Export Chat…')).toBeUndefined()
  })

  it("saves the chat's export in its own profile, and tells only a failure", async () => {
    const path = '../src/renderer/src/state/chatExport.ts'
    const { exportChat } = (await import(/* @vite-ignore */ path)) as { exportChat: (id: string, profile: string | undefined, title: string, tell: (t: string) => void) => Promise<void> }
    const tell = vi.fn()
    await exportChat('writer-chat', 'writer', 'Writer chat', tell)
    expect(saves).toEqual([['writer-chat', 'writer', 'Writer chat']])
    outcome = 'cancelled'
    await exportChat('writer-chat', 'writer', 'Writer chat', tell)
    expect(tell).not.toHaveBeenCalled()
    outcome = 'This chat is no longer on your Hermes host.'
    await exportChat('writer-chat', undefined, 'Writer chat', tell)
    expect(tell).toHaveBeenCalledWith('This chat is no longer on your Hermes host.')
  })
})
