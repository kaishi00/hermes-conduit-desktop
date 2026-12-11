// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatCategories } from '../src/renderer/src/state/chatCategories'
import { dismissAllDialogs } from '../src/renderer/src/state/dialogs'
import { settle } from './hookHarness'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

const http = vi.fn((..._args: unknown[]): Promise<unknown> => Promise.resolve({}))
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args), rpc: () => Promise.resolve({}) },
  shownHostHttp: () => async () => ({})
}))

let host: HTMLDivElement
let root: Root | undefined
const load = async <T>(file: string) => (await import(/* @vite-ignore */ `../src/renderer/src/${file}`)) as T
const click = async (el: Element | null | undefined) => {
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await settle()
}
const headings = () => [...host.querySelectorAll('button.sect')].map(b => b.textContent)
const rowTitles = () => [...host.querySelectorAll('.row-wrap')].map(r => r.textContent ?? '')

beforeEach(() => {
  http.mockReset().mockResolvedValue({})
  localStorage.clear()
  dismissAllDialogs()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'darwin' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  dismissAllDialogs()
  if (root) act(() => root!.unmount())
  root = undefined
  host.remove()
})

/** The list the way the app mounts it: the rows and the filings come from outside, and each change is re-rendered. */
async function mountList(initialRows: Array<{ id: string; title: string; activeAt: number; pinned: boolean }>, initial: ChatCategories) {
  const { ChatList } = await load<{ ChatList: unknown }>('components/ChatList.tsx')
  const { DialogHost } = await load<{ DialogHost: unknown }>('components/Dialogs.tsx')
  const { filingChat, chatCategoryOf } = await load<{ filingChat: (c: ChatCategories, row: { id: string }, name: string | null) => ChatCategories; chatCategoryOf: (c: ChatCategories, row: { id: string }) => string | null }>('state/chatCategories.ts')
  let rows = initialRows
  let categories = initial
  const onPin = vi.fn(async (row: { id: string }) => {
    rows = rows.map(r => (r.id === row.id ? { ...r, pinned: !r.pinned } : r))
    return true
  })
  const onUnpin = vi.fn(async (row: { id: string }) => {
    rows = rows.map(r => (r.id === row.id ? { ...r, pinned: false } : r))
    return true
  })
  const render = () =>
    act(() =>
      root!.render(
        createElement(
          'div',
          null,
          createElement(ChatList as never, {
            rows,
            error: null,
            selectedId: null,
            runningIds: new Set<string>(),
            onSelect: () => {},
            onNewChat: () => {},
            onPin,
            onUnpin,
            categories: {
              categories,
              set: () => {},
              file: (row: { id: string; profile?: string }, name: string | null) => {
                categories = filingChat(categories, row, name)
              },
              rename: () => {},
              remove: () => {},
              move: () => {},
              categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row),
              spansHosts: false
            }
          } as never),
          createElement(DialogHost as never)
        )
      )
    )
  render()
  await settle()
  return { render, onPin, onUnpin, categories: () => categories }
}

// Older than today: a filed chat active today lists over the headings, not under its own (Eric, 2026-12-10).
const now = Date.now() - 2 * 86_400_000
const rows = [
  { id: 'atlas', title: 'Atlas', activeAt: now, pinned: true },
  { id: 'nova', title: 'Nova', activeAt: now - 1000, pinned: false },
  { id: 'orion', title: 'Orion', activeAt: now - 2000, pinned: false }
]

describe('a pinned chat put in a category (desktop#1238)', () => {
  it('leaves Pinned for the category and says so, from the row menu', async () => {
    const list = await mountList(rows, { order: ['Work'], chats: { default: { nova: 'Work' } } })
    expect(headings()).toEqual(['Pinned', 'Work', 'Previous 7 days'])

    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.startsWith('Category')))
    await click([...host.querySelectorAll('[role="menuitemradio"]')].find(el => el.textContent?.trim() === 'Work'))
    list.render()
    await settle()

    expect(list.onUnpin).toHaveBeenCalledTimes(1)
    expect(list.onPin).not.toHaveBeenCalled()
    expect(list.categories().chats.default).toEqual({ nova: 'Work', atlas: 'Work' })
    expect(headings()).toEqual(['Work', 'Previous 7 days'])
    expect(host.querySelector('.conduit-dialog')?.textContent).toContain('“Atlas” moved from Pinned to Work.')
  })

  it('keeps the category when a chat filed while pinned is unpinned', async () => {
    const list = await mountList(rows, { order: ['Work'], chats: { default: { atlas: 'Work' } } })
    expect(headings()).toEqual(['Pinned', 'Previous 7 days'])
    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === 'Unpin'))
    list.render()
    await settle()
    expect(headings()).toEqual(['Work', 'Previous 7 days'])
    expect(rowTitles().filter(r => r.includes('Atlas'))).toHaveLength(1)
  })

  it('leaves the pin alone when an unpinned chat is filed or a pinned one is taken out of its category', async () => {
    const list = await mountList(rows, { order: ['Work'], chats: { default: { atlas: 'Work', nova: 'Work' } } })
    const nova = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Nova'))!
    await click(nova.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.startsWith('Category')))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === 'Remove from Category'))
    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.startsWith('Category')))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === 'Remove from Category'))
    expect(list.onPin).not.toHaveBeenCalled()
    expect(list.onUnpin).not.toHaveBeenCalled()
  })
})

describe('categoryStep (the open chat\'s ⋯ menu)', () => {
  const control = () => ({ categories: { order: ['Work'], chats: { default: { nova: 'Work' } } } as ChatCategories, file: vi.fn() })

  it('unpins a pinned chat it files, once, and files it first', async () => {
    const { categoryStep } = await load<{ categoryStep: (...args: unknown[]) => { file: (name: string | null) => void } }>('state/chatMenu.ts')
    const c = control()
    const unpin = vi.fn(async () => true)
    categoryStep(c, { id: 'atlas', title: 'Atlas', pinned: true }, async () => 'Home', undefined, unpin).file('Work')
    await settle()
    expect(c.file).toHaveBeenCalledWith(expect.objectContaining({ id: 'atlas' }), 'Work')
    expect(unpin).toHaveBeenCalledTimes(1)
  })

  it('asks no more than once, and never unpins an unpinned chat or a removal', async () => {
    const { categoryStep } = await load<{ categoryStep: (...args: unknown[]) => { file: (name: string | null) => void } }>('state/chatMenu.ts')
    const c = control()
    const refused = vi.fn(async () => false)
    categoryStep(c, { id: 'atlas', title: 'Atlas', pinned: true }, async () => null, undefined, refused).file('Work')
    categoryStep(c, { id: 'atlas', title: 'Atlas', pinned: true }, async () => null, undefined, refused).file(null)
    const other = vi.fn(async () => true)
    categoryStep(c, { id: 'orion', title: 'Orion', pinned: false }, async () => null, undefined, other).file('Work')
    await settle()
    expect(refused).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
  })
})

describe('the row menu unpins explicitly (review of desktop#1358)', () => {
  it('never pins a chat whose pin changed after the menu opened', async () => {
    // The row snapshot says pinned, but the list's own toggle would now pin it: only the explicit unpin may run.
    const list = await mountList(rows, { order: ['Work'], chats: { default: { nova: 'Work' } } })
    list.onPin.mockImplementation(async () => {
      throw new Error('the toggling onPin must not be used to file a chat')
    })
    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.startsWith('Category')))
    await click([...host.querySelectorAll('[role="menuitemradio"]')].find(el => el.textContent?.trim() === 'Work'))
    expect(list.onUnpin).toHaveBeenCalledWith(expect.objectContaining({ id: 'atlas' }))
  })
})

describe('the notice for an untitled chat (review of desktop#1358)', () => {
  it('names it Untitled chat, never its session id', async () => {
    const { fileChat } = await load<{ fileChat: (...args: unknown[]) => void }>('state/chatMenu.ts')
    const { DialogHost } = await load<{ DialogHost: unknown }>('components/Dialogs.tsx')
    act(() => root!.render(createElement(DialogHost as never)))
    fileChat(vi.fn(), { id: '20261204_101500_ab12cd', pinned: true }, 'Work', async () => true)
    await settle()
    const text = host.querySelector('.conduit-dialog')?.textContent ?? ''
    expect(text).toContain('“Untitled chat” moved from Pinned to Work.')
    expect(text).not.toContain('ab12cd')
  })
})

describe('a chat whose pin the menu does not know (review of desktop#1358)', () => {
  const sessionUrl = (id: string) => `/api/sessions/${id}`
  const answers = (pinned: unknown) =>
    http.mockImplementation(async (method: unknown, path: unknown) => (method === 'GET' && String(path).startsWith('/api/sessions/') && !String(path).includes('/mutation') ? pinned : {}))
  const patches = () => http.mock.calls.filter(c => c[0] === 'PATCH')

  async function windowMenu() {
    const { useWindowChatMenu } = await load<{ useWindowChatMenu: (chat: Record<string, unknown>) => Array<{ key: string; items?: () => Promise<Array<{ key: string; onClick?: () => void }>> | Array<{ key: string; onClick?: () => void }> }> | undefined }>('state/useWindowChatMenu.ts')
    const { DialogHost } = await load<{ DialogHost: unknown }>('components/Dialogs.tsx')
    const file = vi.fn()
    let items: ReturnType<typeof useWindowChatMenu>
    const Window = () => {
      items = useWindowChatMenu({
        id: 'atlas', profile: 'default', title: 'Atlas', host: 'h', connected: true, on: true, onRenamed: () => {}, setFolder: async () => {},
        categories: { categories: { order: ['Work'], chats: { default: { nova: 'Work' } } }, file, set: () => {}, rename: () => {}, remove: () => {}, move: () => {} }
      })
      return createElement(DialogHost as never)
    }
    act(() => root!.render(createElement(Window)))
    await settle()
    const fileInto = async () => {
      const category = items!.find(i => i.key === 'category')!
      const lines = await category.items!()
      lines.find(l => l.key === 'category:Work')!.onClick!()
      await settle()
    }
    return { fileInto, file }
  }

  it("a chat's own window unpins a pinned chat it files, and says so", async () => {
    answers({ id: 'atlas', pinned: 1 })
    const w = await windowMenu()
    await w.fileInto()
    expect(w.file).toHaveBeenCalledWith(expect.objectContaining({ id: 'atlas' }), 'Work')
    expect(http).toHaveBeenCalledWith('GET', sessionUrl('atlas'))
    expect(patches()).toHaveLength(1)
    expect(patches()[0]![2]).toMatchObject({ pinned: false })
    expect(host.querySelector('.conduit-dialog')?.textContent).toContain('“Atlas” moved from Pinned to Work.')
  })

  it("a chat's own window leaves an unpinned chat, and one it can't read, alone", async () => {
    answers({ session: { id: 'atlas', pinned: false } })
    await (await windowMenu()).fileInto()
    answers('not a session')
    await (await windowMenu()).fileInto()
    http.mockRejectedValue(new Error('offline'))
    await (await windowMenu()).fileInto()
    expect(patches()).toHaveLength(0)
    expect(host.querySelector('.conduit-dialog')).toBeNull()
  })

  it('a Projects page chat the list lacks is read from Hermes, then unpinned only if pinned', async () => {
    const { categoryStep, filingUnpin, projectChatRow } = await load<{
      categoryStep: (...args: unknown[]) => { file: (name: string | null) => void }
      filingUnpin: (row: object, known: boolean, read: () => Promise<boolean | null>, unpin: () => Promise<boolean>) => { row: object; unpin: () => Promise<boolean> }
      projectChatRow: (item: object, rows: unknown[], profile: string) => { row: { id: string; title: string; pinned: boolean }; skip: string[] }
    }>('state/chatMenu.ts')
    const { row, skip } = projectChatRow({ id: 'atlas', title: 'Atlas', archived: false }, [], 'default')
    expect(skip).toContain('pin')
    const run = async (read: boolean | null) => {
      const unpin = vi.fn(async () => true)
      const filing = filingUnpin(row, !skip.includes('pin'), async () => read, unpin)
      categoryStep({ categories: { order: [], chats: {} }, file: vi.fn() }, filing.row, async () => null, undefined, filing.unpin).file('Work')
      await settle()
      return unpin
    }
    expect(await run(true)).toHaveBeenCalledTimes(1)
    expect(await run(false)).not.toHaveBeenCalled()
    expect(await run(null)).not.toHaveBeenCalled()
  })
})
