// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  categoryChips,
  chosenCategoryChip,
  inChatCategory,
  readCategoryChip,
  readCategoryChips,
  writeCategoryChip,
  writeCategoryChips,
  type ChatCategories
} from '../src/renderer/src/state/chatCategories'
import { dismissAllDialogs } from '../src/renderer/src/state/dialogs'
import { accessibilityViolations } from './axe'
import { settle } from './hookHarness'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

const http = vi.fn((..._args: unknown[]) => Promise.resolve({}))
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args), rpc: async () => ({}) },
  shownHostHttp: () => async (...args: unknown[]) => http(...args)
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
const rightClick = async (el: Element | null | undefined) => {
  act(() => {
    el!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
  })
  await settle()
}

beforeEach(() => {
  localStorage.clear()
  dismissAllDialogs()
  http.mockReset().mockResolvedValue({})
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

const filed: ChatCategories = { order: ['Work', 'Home'], chats: { default: { a: 'Work', b: 'Home', c: 'work' } } }

describe('chips above the list: the pure parts', () => {
  it('makes a chip per category with chats, in the headings order, counting unread and waiting once each', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
    const chips = categoryChips(rows, filed, { unread: r => r.id === 'a' || r.id === 'c', waiting: r => r.id === 'c' })
    expect(chips.map(({ name, count, unread, waiting }) => ({ name, count, unread, waiting }))).toEqual([
      { name: 'Work', count: 2, unread: 1, waiting: 1 },
      { name: 'Home', count: 1, unread: 0, waiting: 0 }
    ])
  })

  it('leaves out a category none of the rows is in', () => {
    expect(categoryChips([{ id: 'b' }], filed, { unread: () => false, waiting: () => false }).map(c => c.name)).toEqual(['Home'])
  })

  it('matches a category in any case', () => {
    expect(inChatCategory(filed, { id: 'c' }, 'WORK')).toBe(true)
    expect(inChatCategory(filed, { id: 'b' }, 'Work')).toBe(false)
    expect(inChatCategory(filed, { id: 'd' }, 'Work')).toBe(false)
  })

  it('shows a kept chip only while a chip of that name is offered, else All', () => {
    const chips = categoryChips([{ id: 'a' }], filed, { unread: () => false, waiting: () => false })
    expect(chosenCategoryChip('work', chips)).toBe('Work')
    expect(chosenCategoryChip('Home', chips)).toBeNull()
    expect(chosenCategoryChip(null, chips)).toBeNull()
  })

  it('keeps the choice and the chosen chip on this computer, off and All by default', () => {
    expect(readCategoryChips()).toBe(false)
    expect(readCategoryChip()).toBeNull()
    writeCategoryChips(true)
    writeCategoryChip('Work')
    expect(readCategoryChips()).toBe(true)
    expect(readCategoryChip()).toBe('Work')
    writeCategoryChip(null)
    expect(readCategoryChip()).toBeNull()
  })
})

describe('chips above the list: the chat list', () => {
  const now = Date.now()
  const rows = [
    { id: 'a', title: 'Alpha', activeAt: now, pinned: false, unread: true },
    { id: 'b', title: 'Beta', activeAt: now - 1000, pinned: false },
    { id: 'n', title: 'Unfiled', activeAt: now - 2000, pinned: false },
    { id: 'w', title: 'Waits', activeAt: now - 3000, pinned: false }
  ]
  const categories: ChatCategories = { order: ['Work', 'Home'], chats: { default: { a: 'Work', b: 'Home', w: 'Work' } } }
  const marks = { stars: [], seen: {}, baseline: now + 60_000, unread: [] }

  async function renderList(extra: Record<string, unknown> = {}) {
    const { ChatList } = await load<{ ChatList: unknown }>('components/ChatList.tsx')
    act(() =>
      root!.render(
        createElement(ChatList as never, {
          rows,
          error: null,
          selectedId: null,
          runningIds: new Set<string>(),
          waitingIds: new Set(['w']),
          marks,
          onSelect: () => {},
          onNewChat: () => {},
          onPin: async () => true,
          categories: { categories, set: () => {}, file: () => {}, rename: () => {}, remove: () => {}, move: () => {} },
          ...extra
        } as never)
      )
    )
    await settle()
  }
  const titles = () => [...host.querySelectorAll('.row .row-title')].map(el => el.textContent)
  const chipLabels = () => [...host.querySelectorAll('.category-chip')].map(el => el.textContent)

  it('keeps headings by default', async () => {
    await renderList()
    expect(host.querySelector('.category-chips')).toBeNull()
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toContain('Work')
  })

  it('lists every chat newest first under All, with chips counting unread and waiting chats and a tag on each filed chat', async () => {
    writeCategoryChips(true)
    await renderList()
    expect(chipLabels()).toEqual(['All', 'Unread1', 'Active now1', 'Work11', 'Home'])
    expect(host.querySelector('.category-chip.on')!.textContent).toBe('All')
    expect(titles()).toEqual(['Alpha', 'Beta', 'Unfiled', 'Waits'])
    expect(host.querySelectorAll('.sect-more')).toHaveLength(0)
    expect([...host.querySelectorAll('.row-category')].map(el => el.textContent)).toEqual(['Work', 'Home'])
    expect(await accessibilityViolations(host)).toEqual([])
  })

  it('lists only a chosen chip’s chats, untagged, and goes back to All from All or the chip again', async () => {
    writeCategoryChips(true)
    await renderList()
    await click([...host.querySelectorAll('.category-chip')].find(el => el.textContent?.startsWith('Work')))
    expect(titles()).toEqual(['Alpha', 'Waits'])
    expect(host.querySelectorAll('.row-category')).toHaveLength(0)
    expect(readCategoryChip()).toBe('Work')
    await click(host.querySelector('.category-chip.on'))
    expect(titles()).toEqual(['Alpha', 'Beta', 'Unfiled', 'Waits'])
    expect(readCategoryChip()).toBeNull()
  })

  it('goes back to All when a chat outside the chosen chip is opened', async () => {
    writeCategoryChips(true)
    writeCategoryChip('Home')
    await renderList({ selectedId: 'b' })
    expect(titles()).toEqual(['Beta'])
    await renderList({ selectedId: 'a' })
    expect(host.querySelector('.category-chip.on')!.textContent).toBe('All')
    expect(titles()).toEqual(['Alpha', 'Beta', 'Unfiled', 'Waits'])
  })

  it('lists every unread chat from the Unread chip in one click, within a chosen category too', async () => {
    writeCategoryChips(true)
    await renderList()
    const unread = () => [...host.querySelectorAll('.category-chip')].find(el => el.textContent?.startsWith('Unread'))!
    await click(unread())
    expect(unread().getAttribute('aria-pressed')).toBe('true')
    expect(titles()).toEqual(['Alpha'])
    await click([...host.querySelectorAll('.category-chip')].find(el => el.textContent?.startsWith('Home')))
    expect(titles()).toEqual([])
    expect(unread().textContent).toBe('Unread')
    await click([...host.querySelectorAll('.category-chip')].find(el => el.textContent === 'All'))
    expect(unread().getAttribute('aria-pressed')).toBe('false')
    expect(readCategoryChip()).toBeNull()
    expect(titles()).toEqual(['Alpha', 'Beta', 'Unfiled', 'Waits'])
    expect(await accessibilityViolations(host)).toEqual([])
  })

  it('lists the chats running or waiting on the person from Active now, which takes Unread’s place', async () => {
    writeCategoryChips(true)
    await renderList({ runningIds: new Set(['b']) })
    const chip = (label: string) => [...host.querySelectorAll('.category-chip')].find(el => el.textContent?.startsWith(label))!
    expect(chip('Active now').textContent).toBe('Active now2')
    await click(chip('Unread'))
    await click(chip('Active now'))
    expect(chip('Unread').getAttribute('aria-pressed')).toBe('false')
    expect(chip('Active now').getAttribute('aria-pressed')).toBe('true')
    expect(titles()).toEqual(['Beta', 'Waits'])
    await click(chip('Work'))
    expect(titles()).toEqual(['Waits'])
    expect(await accessibilityViolations(host)).toEqual([])
  })

  it('shows All, Unread and Active now with no categories, and keeps the day sections', async () => {
    writeCategoryChips(true)
    await renderList({ categories: { categories: { order: [], chats: {} }, set: () => {}, file: () => {}, rename: () => {}, remove: () => {}, move: () => {} } })
    expect(chipLabels()).toEqual(['All', 'Unread1', 'Active now1'])
    expect(host.querySelectorAll('.row-category')).toHaveLength(0)
    expect(titles()).toEqual(['Alpha', 'Beta', 'Unfiled', 'Waits'])
  })

  it('marks a chip’s unread chats read from its menu, leaving the waiting ones', async () => {
    writeCategoryChips(true)
    const toggled: string[] = []
    await renderList({ onToggleRead: (row: { id: string }) => toggled.push(row.id) })
    await rightClick([...host.querySelectorAll('.category-chip')].find(el => el.textContent?.startsWith('Work')))
    expect([...host.querySelectorAll('[role="menuitem"]')].map(el => el.textContent?.trim())).toEqual([
      'Mark All as Read',
      'Rename…',
      'Move Earlier',
      'Move Later',
      'Delete Category'
    ])
    await click([...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent === 'Mark All as Read'))
    expect(toggled).toEqual(['a'])
  })

  it('offers Chips above the list in the Filter menu, off by default', async () => {
    await renderList({ categories: { categories: { order: [], chats: {} }, set: () => {}, file: () => {}, rename: () => {}, remove: () => {}, move: () => {} } })
    await click(host.querySelector('.filter-button'))
    const item = [...host.querySelectorAll('[role="menuitemcheckbox"]')].find(el => el.textContent?.includes('Chips above the list'))
    expect(item?.getAttribute('aria-checked')).toBe('false')
    await click(item)
    expect(readCategoryChips()).toBe(true)
    expect(host.querySelector('.category-chips')).not.toBeNull()
    expect(await accessibilityViolations(host)).toEqual([])
  })
})
