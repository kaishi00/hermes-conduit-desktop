// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Hermes' full-text search finds Beta (held by the list, filtered out by the query) and Old (older than the list).
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) =>
      path.startsWith('/api/sessions/search')
        ? {
            results: [
              { session_id: 'b', snippet: 'the >>>gpu<<< setup', title: 'Beta' },
              { session_id: 'old', snippet: '>>>gpu<<< again', title: 'Old' }
            ]
          }
        : { ok: true }
  },
  GatewayError: class extends Error {}
}))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'darwin' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})
afterEach(() => vi.useRealTimers())

describe('In messages (desktop#1254)', () => {
  it('opens a held chat’s row menu where the right-click was, and none for a chat the list doesn’t hold', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const onRename = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(ChatList as never, {
          rows: [
            { id: 'a', title: 'Alpha gpu', activeAt: Date.now(), pinned: false },
            { id: 'b', title: 'Beta', activeAt: Date.now(), pinned: false }
          ],
          error: null,
          selectedId: null,
          runningIds: new Set<string>(),
          onSelect: () => {},
          onNewChat: () => {},
          onPin: async () => true,
          onRename,
          onArchive: async () => true
        } as never)
      )
    )
    const field = host.querySelector('input[type="search"], input') as HTMLInputElement
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(field, 'gpu')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    const group = host.querySelector('[role="group"][aria-label="In messages"]') as HTMLElement
    expect(group).not.toBeNull()
    const wraps = [...group.querySelectorAll('.row-wrap')] as HTMLElement[]
    expect(wraps.map(w => w.querySelector('.row-title')?.textContent)).toEqual(['Beta', 'Old'])

    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 640 })
    act(() => wraps[0].dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    const menu = host.querySelector('.row-menu') as HTMLElement
    expect(menu).not.toBeNull()
    expect(menu.style.left).toBe('120px')
    expect(menu.style.top).toBe('640px')
    expect([...menu.querySelectorAll('[role="menuitem"]')].some(b => b.textContent === 'Rename')).toBe(true)

    // Rename edits the match in place: it is the chat's only row on screen.
    const rename = [...menu.querySelectorAll('[role="menuitem"]')].find(b => b.textContent === 'Rename') as HTMLElement
    act(() => rename.click())
    const editor = group.querySelector('input.row-rename') as HTMLInputElement
    expect(editor).not.toBeNull()
    expect(editor.value).toBe('Beta')
    act(() => {
      setValue.call(editor, 'Beta setup')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), 'Beta setup')
    expect(group.querySelector('input.row-rename')).toBeNull()

    // The ⋯ button opens the same menu, for the keyboard; only the held match has one.
    const heldWraps = [...group.querySelectorAll('.row-wrap')] as HTMLElement[]
    expect(heldWraps.map(w => !!w.querySelector('.row-more'))).toEqual([true, false])
    act(() => (heldWraps[0].querySelector('.row-more') as HTMLElement).click())
    expect(host.querySelector('.row-menu')).not.toBeNull()
    act(() => window.dispatchEvent(new MouseEvent('click')))
    expect(host.querySelector('.row-menu')).toBeNull()
    const unheld = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 700 })
    act(() => heldWraps[1].dispatchEvent(unheld))
    expect(unheld.defaultPrevented).toBe(false)
    expect(host.querySelector('.row-menu')).toBeNull()
    act(() => root.unmount())
  })
})
