// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatCategories } from '../src/renderer/src/state/chatCategories'
import { dismissAllDialogs } from '../src/renderer/src/state/dialogs'
import { settle } from './hookHarness'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: () => Promise.resolve({}), rpc: () => Promise.resolve({}) },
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
  const { filingChat } = await load<{ filingChat: (c: ChatCategories, row: { id: string }, name: string | null) => ChatCategories }>('state/chatCategories.ts')
  let rows = initialRows
  let categories = initial
  const onPin = vi.fn(async (row: { id: string }) => {
    rows = rows.map(r => (r.id === row.id ? { ...r, pinned: !r.pinned } : r))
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
            categories: {
              categories,
              set: () => {},
              file: (row: { id: string; profile?: string }, name: string | null) => {
                categories = filingChat(categories, row, name)
              },
              rename: () => {},
              remove: () => {},
              move: () => {}
            }
          } as never),
          createElement(DialogHost as never)
        )
      )
    )
  render()
  await settle()
  return { render, onPin, categories: () => categories }
}

const now = Date.now()
const rows = [
  { id: 'atlas', title: 'Atlas', activeAt: now, pinned: true },
  { id: 'nova', title: 'Nova', activeAt: now - 1000, pinned: false },
  { id: 'orion', title: 'Orion', activeAt: now - 2000, pinned: false }
]

describe('a pinned chat put in a category (desktop#1238)', () => {
  it('leaves Pinned for the category and says so, from the row menu', async () => {
    const list = await mountList(rows, { order: ['Work'], chats: { default: { nova: 'Work' } } })
    expect(headings()).toEqual(['Pinned', 'Today', 'Work'])

    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.startsWith('Category')))
    await click([...host.querySelectorAll('[role="menuitemradio"]')].find(el => el.textContent?.trim() === 'Work'))
    list.render()
    await settle()

    expect(list.onPin).toHaveBeenCalledTimes(1)
    expect(list.categories().chats.default).toEqual({ nova: 'Work', atlas: 'Work' })
    expect(headings()).toEqual(['Today', 'Work'])
    expect(host.querySelector('.conduit-dialog')?.textContent).toContain('“Atlas” moved from Pinned to Work.')
  })

  it('keeps the category when a chat filed while pinned is unpinned', async () => {
    const list = await mountList(rows, { order: ['Work'], chats: { default: { atlas: 'Work' } } })
    expect(headings()).toEqual(['Pinned', 'Today'])
    const atlas = [...host.querySelectorAll('.row-wrap')].find(r => r.textContent?.includes('Atlas'))!
    await click(atlas.querySelector('.row-more'))
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === 'Unpin'))
    list.render()
    await settle()
    expect(headings()).toEqual(['Today', 'Work'])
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
