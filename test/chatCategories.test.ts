// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chatCategoryNames,
  chatCategoryOf,
  chatCategorySections,
  cleanChatCategories,
  filingChat,
  forgetChatCategory,
  movingChatCategory,
  NO_CHAT_CATEGORIES,
  refilingChats,
  useChatCategories,
  withCategoryHeadings,
  hiddenCategoryMarks,
  type ChatCategories
} from '../src/renderer/src/state/chatCategories'

vi.mock('../src/renderer/src/state/dialogs', () => ({
  ask: async () => true,
  askText: async () => 'Job',
  useFrontDialog: () => null
}))

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: async () => ({ ok: true }) },
  GatewayError: class extends Error {}
}))

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

describe('chat categories (issue 3658)', () => {
  it('files a chat under its lineage root in its own profile, and finds it by either id', () => {
    const row = { id: 's2', lineageRoot: 'root', profile: 'coder' }
    const filed = filingChat(NO_CHAT_CATEGORIES, row, ' Work ')
    expect(filed.chats).toEqual({ coder: { root: 'Work' } })
    expect(chatCategoryOf(filed, { id: 'root', profile: 'Coder' })).toBe('Work')
    expect(chatCategoryOf(filed, { id: 'root' })).toBeNull()
    expect(filingChat(filed, row, null).chats).toEqual({})
  })

  it('forgets a deleted chat from the saved filings and sends the change', async () => {
    localStorage.setItem('conduit.chatCategories.h', JSON.stringify({ order: ['Work'], chats: { default: { root: 'Work', other: 'Home' } } }))
    const http = vi.fn(async () => ({}))
    const heard = vi.fn()
    window.addEventListener('conduit:chat-categories-changed', heard)
    forgetChatCategory('h', { id: 's2', lineageRoot: 'root' }, http)
    expect(JSON.parse(localStorage.getItem('conduit.chatCategories.h')!).chats).toEqual({ default: { other: 'Home' } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(http).toHaveBeenCalledWith('PUT', expect.any(String), expect.objectContaining({ changes: { 'chats.categories': { order: ['Work'], chats: { default: { other: 'Home' } } } } }))
    expect(heard).toHaveBeenCalledTimes(1)
    // A chat in no category changes nothing.
    forgetChatCategory('h', { id: 'none' }, http)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('sends one change at a time, the next carrying everything kept since', async () => {
    localStorage.setItem('conduit.chatCategories.q', JSON.stringify({ order: [], chats: { default: { a: 'A', b: 'B', c: 'C' } } }))
    const answers: Array<() => void> = []
    const sent: unknown[] = []
    const http = vi.fn((_method: string, _path: string, body?: unknown) => {
      sent.push((body as { changes: Record<string, unknown> }).changes['chats.categories'])
      return new Promise<unknown>(resolve => answers.push(() => resolve({})))
    })
    const tick = () => new Promise(resolve => setTimeout(resolve, 0))
    forgetChatCategory('q', { id: 'a' }, http)
    await tick()
    forgetChatCategory('q', { id: 'b' }, http)
    forgetChatCategory('q', { id: 'c' }, http)
    await tick()
    // The first is still on its way: nothing else goes yet.
    expect(http).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('conduit.chatCategories.q.unsent')).toBe('1')
    answers[0]()
    await tick()
    // Then one send with both later changes.
    expect(http).toHaveBeenCalledTimes(2)
    expect(sent[1]).toBeNull()
    expect(localStorage.getItem('conduit.chatCategories.q.unsent')).toBe('1')
    answers[1]()
    await tick()
    expect(localStorage.getItem('conduit.chatCategories.q.unsent')).toBeNull()
  })

  it('reads the synced copy on each connection, unless a change made away from the host is still unsent', async () => {
    const synced = { order: ['Home'], chats: { default: { a: 'Home' } } }
    let fail = true
    const http = vi.fn(async (method: string) => {
      if (method === 'GET') return { values: { 'chats.categories': { value: synced } } }
      if (fail) throw new Error('offline')
      return {}
    })
    let control: ReturnType<typeof useChatCategories> | undefined
    const Probe = ({ connected }: { connected: boolean }) => {
      control = useChatCategories('h', connected, http)
      return null
    }
    const root = createRoot(document.createElement('div'))
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    await act(async () => root.render(createElement(Probe, { connected: true })))
    await flush()
    expect(control!.categories.chats).toEqual(synced.chats)
    // Filed while the connection is down: the PUT fails.
    await act(async () => root.render(createElement(Probe, { connected: false })))
    await act(async () => control!.file({ id: 'b' }, 'Work'))
    await flush()
    fail = false
    http.mockClear()
    await act(async () => root.render(createElement(Probe, { connected: true })))
    await flush()
    // Back: the change goes out, and the synced copy doesn't replace it.
    expect(http).toHaveBeenCalledWith('PUT', expect.any(String), expect.objectContaining({ changes: { 'chats.categories': expect.objectContaining({ chats: { default: { a: 'Home', b: 'Work' } } }) } }))
    expect(http).not.toHaveBeenCalledWith('GET', expect.any(String))
    expect(control!.categories.chats).toEqual({ default: { a: 'Home', b: 'Work' } })
    // Sent: the next connection reads the synced copy again.
    await act(async () => root.render(createElement(Probe, { connected: false })))
    await act(async () => root.render(createElement(Probe, { connected: true })))
    await flush()
    expect(http).toHaveBeenCalledWith('GET', expect.any(String))
    expect(control!.categories.chats).toEqual(synced.chats)
    root.unmount()
  })

  it('keeps a chat filed while the synced copy was on its way', async () => {
    let answer: (value: unknown) => void = () => {}
    const http = vi.fn((method: string) =>
      method === 'GET' ? new Promise(resolve => (answer = resolve)) : Promise.resolve({})
    )
    let control: ReturnType<typeof useChatCategories> | undefined
    const Probe = () => {
      control = useChatCategories('g', true, http)
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(createElement(Probe)))
    await act(async () => control!.file({ id: 'b' }, 'Work'))
    await act(async () => {
      answer({ values: { 'chats.categories': { value: { order: [], chats: { default: { a: 'Home' } } } } } })
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(control!.categories.chats).toEqual({ default: { b: 'Work' } })
    expect(JSON.parse(localStorage.getItem('conduit.chatCategories.g')!).chats).toEqual({ default: { b: 'Work' } })
    root.unmount()
  })

  it('draws no headings while nothing is filed', () => {
    const rows = [{ id: 'a' }, { id: 'b' }]
    expect(chatCategorySections(rows, NO_CHAT_CATEGORIES)).toEqual({ headings: [], unfiled: rows })
  })

  it('groups by name in any case across profiles, in the synced order', () => {
    const categories: ChatCategories = { order: ['Home'], chats: { default: { a: 'Work', c: 'home' }, coder: { b: 'work' } } }
    const rows = [{ id: 'a' }, { id: 'x' }, { id: 'b', profile: 'coder' }, { id: 'c' }]
    const { headings, unfiled } = chatCategorySections(rows, categories)
    expect(headings.map(h => [h.name, h.rows.map(r => r.id)])).toEqual([
      ['home', ['c']],
      ['Work', ['a', 'b']]
    ])
    expect(unfiled.map(r => r.id)).toEqual(['x'])
  })

  it('renames and deletes in every profile, keeping a renamed heading in its place', () => {
    const categories: ChatCategories = { order: ['Work', 'Home'], chats: { default: { a: 'Work' }, coder: { b: 'work', c: 'Home' } } }
    const renamed = refilingChats(categories, 'Work', 'Job')
    expect(renamed.order).toEqual(['Job', 'Home'])
    expect(renamed.chats.coder).toEqual({ b: 'Job', c: 'Home' })
    const deleted = refilingChats(renamed, 'Job', null)
    expect(deleted).toEqual({ order: ['Home'], chats: { coder: { c: 'Home' } } })
    expect(movingChatCategory(deleted, 'Home', -1, ['Work', 'Home']).order[0]).toBe('Home')
  })

  it("reads the phone's synced shape, dropping blanks", () => {
    expect(cleanChatCategories({ order: [' ', 'Work'], chats: { default: { a: ' ', '': 'Work', b: 'Home' }, '': { c: 'X' } } })).toEqual({
      order: ['Work'],
      chats: { default: { b: 'Home' } }
    })
    expect(cleanChatCategories(null)).toEqual(NO_CHAT_CATEGORIES)
    expect(chatCategoryNames({ order: ['Work'], chats: { default: { a: 'Home', b: 'Work' } } })).toEqual(['Work', 'Home'])
  })

  it('puts the headings under Pinned and caps each at five, the open chat kept', () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `r${i}` }))
    const categories: ChatCategories = { order: [], chats: { default: Object.fromEntries(rows.slice(0, 6).map(r => [r.id, 'Work'])) } }
    const sections = [
      { title: 'Pinned', key: 'date:pinned', rows: [{ id: 'p' }] },
      { title: 'Today', key: 'date:today', rows }
    ]
    const options = { fileable: () => true, showsAll: () => false, openId: 'r5', pinnedKey: 'date:pinned' }
    const out = withCategoryHeadings(sections, categories, options)
    expect(out.map(s => s.key)).toEqual(['date:pinned', 'cat:work', 'date:today'])
    expect(out[1]!.rows.map(r => r.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5'])
    expect(out[1]!.allRows?.map(r => r.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5'])
    expect(out[2]!.rows.map(r => r.id)).toEqual(['r6'])
    const withoutOpen = withCategoryHeadings(sections, categories, { ...options, openId: null })
    expect(withoutOpen[1]).toMatchObject({ hidden: 1, category: 'Work', profile: 'cat:work' })
    expect(withCategoryHeadings(sections, categories, { ...options, showsAll: () => true })[1]).toMatchObject({ hidden: 0, extra: 1 })
  })

  it("puts every chat active today above the headings, filed or not, and older days below them", () => {
    const categories: ChatCategories = { order: [], chats: { default: { f: 'Work', y: 'Work' } } }
    const sections = [
      { title: 'Pinned', key: 'date:pinned', rows: [{ id: 'p' }] },
      { title: 'Today', key: 'date:today', rows: [{ id: 'f' }, { id: 'new' }] },
      { title: 'Yesterday', key: 'date:yesterday', rows: [{ id: 'y' }, { id: 'old' }] }
    ]
    const options = { fileable: () => true, showsAll: () => false, openId: null, pinnedKey: 'date:pinned', freshKey: 'date:today' }
    const out = withCategoryHeadings(sections, categories, options)
    expect(out.map(s => s.key)).toEqual(['date:pinned', 'date:today', 'cat:work', 'date:yesterday'])
    // The filed chat with a reply today stays in Today (Eric, 2026-12-10); its heading lists the older one.
    expect(out[1]!.rows.map(r => r.id)).toEqual(['f', 'new'])
    expect(out[2]!.rows.map(r => r.id)).toEqual(['y'])
    expect(out[3]!.rows.map(r => r.id)).toEqual(['old'])
    // Only today's chats filed: no heading yet, the sections as they were.
    const todayOnly: ChatCategories = { order: [], chats: { default: { f: 'Work' } } }
    expect(withCategoryHeadings(sections, todayOnly, options)).toEqual(sections)
  })

  it("counts the unread and waiting chats a heading hides, folded or past Show more", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `r${i}` }))
    const section = { title: 'Work', key: 'cat:work', category: 'Work', rows: rows.slice(0, 5), allRows: rows }
    const unread = (r: { id: string }) => ['r1', 'r6'].includes(r.id)
    const waiting = (r: { id: string }) => r.id === 'r5' || r.id === 'r2'
    // Open: only r5 and r6 are past Show more.
    expect(hiddenCategoryMarks(section, false, unread, waiting)).toEqual({ unread: 1, waiting: 1 })
    // Folded: every chat is hidden.
    expect(hiddenCategoryMarks(section, true, unread, waiting)).toEqual({ unread: 2, waiting: 2 })
    expect(hiddenCategoryMarks({ ...section, rows }, false, unread, waiting)).toEqual({ unread: 0, waiting: 0 })
    // r5 nested under a listed parent shows on it: open, it isn't hidden; folded, it is.
    const nested = (r: { id: string }) => r.id === 'r5'
    expect(hiddenCategoryMarks(section, false, unread, waiting, nested)).toEqual({ unread: 1, waiting: 0 })
    expect(hiddenCategoryMarks(section, true, unread, waiting, nested)).toEqual({ unread: 2, waiting: 2 })
  })

  it('shows headings in the chat list once a chat is filed, and files one from its menu', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const now = Date.now()
    const rows = [
      { id: 'a', title: 'Alpha', activeAt: now, pinned: false },
      // Older than yesterday: a filed chat active today lists over the headings (Eric, 2026-12-10).
      { id: 'b', title: 'Beta', activeAt: now - 2 * 86_400_000, pinned: false, profile: 'coder' }
    ]
    let categories: ChatCategories = NO_CHAT_CATEGORIES
    const file = vi.fn((row: { id: string; profile?: string }, name: string | null) => {
      categories = filingChat(categories, row, name)
    })
    const control = () => ({ categories, set: vi.fn(), file, rename: vi.fn(), remove: vi.fn(), move: vi.fn(), categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row), spansHosts: false })
    const props = () => ({ rows, error: null, selectedId: null, runningIds: new Set<string>(), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true, categories: control() })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(ChatList as never, props() as never)))
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toEqual(['Today', 'Previous 7 days'])

    categories = { order: [], chats: { coder: { b: 'Work' } } }
    act(() => root.render(createElement(ChatList as never, props() as never)))
    // Today's chat not filed yet comes before the headings.
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toEqual(['Today', 'Work'])

    // The row's menu: Category › then a name.
    const alpha = [...host.querySelectorAll('.row-wrap')].find(el => el.textContent?.includes('Alpha'))!
    act(() => alpha.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 })))
    const category = [...host.querySelectorAll('[role=menuitem]')].find(b => b.textContent?.startsWith('Category'))!
    act(() => (category as HTMLButtonElement).click())
    const work = [...host.querySelectorAll('[role=menuitemradio]')].find(b => b.textContent === 'Work')!
    act(() => (work as HTMLButtonElement).click())
    expect(file).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'Work')
    act(() => root.render(createElement(ChatList as never, props() as never)))
    // Active today, the filed chat stays over the headings and names its category.
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toEqual(['Today', 'Work'])
    const filedAlpha = [...host.querySelectorAll('.row-wrap')].find(el => el.textContent?.includes('Alpha'))!
    expect(filedAlpha.querySelector('.meta:not(.row-time)')?.textContent).toBe('Work')
    act(() => root.unmount())
  })
  it('names a filed match in a search, which draws no headings', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const earlier = Date.now() - 2 * 86_400_000
    const rows = [
      { id: 'a', title: 'Alpha plan', activeAt: earlier, pinned: false, preview: 'the draft' },
      { id: 'b', title: 'Beta plan', activeAt: earlier - 1000, pinned: false }
    ]
    const categories: ChatCategories = { order: ['Work'], chats: { default: { a: 'Work' } } }
    const control = () => ({ categories, set: vi.fn(), file: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn(), categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row), spansHosts: false })
    const props = { rows, error: null, selectedId: null, runningIds: new Set<string>(), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true, categories: control() }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(ChatList as never, props as never)))
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toEqual(['Work', 'Previous 7 days'])
    const input = host.querySelector('input[aria-label="Search chats"]') as HTMLInputElement
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      set.call(input, 'plan')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelectorAll('.sect-head')).toHaveLength(0)
    const meta = (title: string) =>
      [...host.querySelectorAll('.row-wrap')].find(el => el.textContent?.includes(title))?.querySelector('.meta:not(.row-time)')?.textContent ?? null
    expect(meta('Alpha')).toBe('Work · the draft')
    expect(meta('Beta')).toBeNull()
    act(() => root.unmount())
  })

  it('marks the approvals waiting in the chats a heading hides', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const now = Date.now() - 2 * 86_400_000 // older than today: filed chats active today list over the headings
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, activeAt: now - i * 1000, pinned: false }))
    const categories: ChatCategories = { order: ['Work'], chats: { default: Object.fromEntries(rows.map(r => [r.id, 'Work'])) } }
    const control = () => ({ categories, set: vi.fn(), file: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn(), categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row), spansHosts: false })
    const props = { rows, error: null, selectedId: null, runningIds: new Set<string>(), waitingIds: new Set(['c6']), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true, categories: control() }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(ChatList as never, props as never)))
    const waiting = () => host.querySelector('.sect-head .sect-waiting')?.textContent ?? null
    // c6 is past Show more: the heading says so.
    expect(waiting()).toBe('1 to approve')
    act(() => (host.querySelector('button.show-more') as HTMLButtonElement).click())
    expect(waiting()).toBeNull()
    // Folded, the heading hides every chat, c6 included.
    act(() => (host.querySelector('.sect-head button.sect') as HTMLButtonElement).click())
    expect(host.querySelectorAll('.row-wrap').length).toBe(0)
    expect(waiting()).toBe('1 to approve')
    act(() => root.unmount())
  })

  it('counts a nested chat whose parent sits in a folded section (desktop#1352)', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const now = Date.now()
    const rows = [
      { id: 'parent', title: 'Parent', activeAt: now, pinned: false },
      // The filed ones older than today, so their heading lists them (Eric, 2026-12-10).
      { id: 'child', title: 'Child', activeAt: now - 2 * 86_400_000, pinned: false, nestUnder: 'parent' },
      { id: 'solo', title: 'Solo', activeAt: now - 2 * 86_400_000 - 1000, pinned: false }
    ]
    const categories: ChatCategories = { order: ['Work'], chats: { default: { child: 'Work', solo: 'Work' } } }
    const control = () => ({ categories, set: vi.fn(), file: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn(), categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row), spansHosts: false })
    const props = { rows, error: null, selectedId: null, runningIds: new Set<string>(), waitingIds: new Set(['child']), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true, categories: control() }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(ChatList as never, props as never)))
    const heading = () => host.querySelector('.sect-head')
    // Today is open: the child shows on its parent's nest line, so the Work heading hides nothing unspoken.
    expect(heading()?.textContent).toBe('Work')
    expect(host.querySelector('.nest-toggle')?.getAttribute('aria-label')).toBe('Parent, 1 session · 1 to approve')
    // Folded, Today draws nothing: the child is off the list, so the Work heading has to say it waits.
    act(() => ([...host.querySelectorAll('button.sect')].find(b => b.textContent === 'Today') as HTMLButtonElement).click())
    expect(host.querySelector('.nest-toggle')).toBeNull()
    expect(heading()?.querySelector('.sect-waiting')?.textContent).toBe('1 to approve')
    act(() => root.unmount())
  })

  it('keeps a heading showing all its chats when it is renamed', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const now = Date.now() - 2 * 86_400_000 // older than today: filed chats active today list over the headings
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, activeAt: now - i * 1000, pinned: false }))
    let categories: ChatCategories = { order: ['Work'], chats: { default: Object.fromEntries(rows.map(r => [r.id, 'Work'])) } }
    const rename = vi.fn((old: string, to: string) => {
      categories = refilingChats(categories, old, to)
    })
    const control = () => ({ categories, set: vi.fn(), file: vi.fn(), rename, remove: vi.fn(), move: vi.fn(), categoryOf: (row: { id: string; profile?: string }) => chatCategoryOf(categories, row), spansHosts: false })
    const props = () => ({ rows, error: null, selectedId: null, runningIds: new Set<string>(), onSelect: () => {}, onNewChat: () => {}, onPin: async () => true, categories: control() })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const shownRows = () => host.querySelectorAll('.row-wrap').length
    act(() => root.render(createElement(ChatList as never, props() as never)))
    expect(shownRows()).toBe(5)
    act(() => (host.querySelector('button.show-more') as HTMLButtonElement).click())
    expect(shownRows()).toBe(7)

    const heading = [...host.querySelectorAll('button.sect')].find(b => b.textContent?.includes('Work'))!
    act(() => heading.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 })))
    const renameItem = [...host.querySelectorAll('[role=menuitem]')].find(b => b.textContent?.startsWith('Rename'))!
    await act(async () => (renameItem as HTMLButtonElement).click())
    expect(rename).toHaveBeenCalledWith('Work', 'Job')
    act(() => root.render(createElement(ChatList as never, props() as never)))
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toContain('Job')
    expect(shownRows()).toBe(7)
    act(() => root.unmount())
  })

  it('keeps in-memory category changes across same-window hooks and sends them even when localStorage.setItem throws (desktop#1296)', async () => {
    localStorage.setItem('conduit.chatCategories.s', JSON.stringify({ order: ['Work'], chats: { default: { a: 'Work' } } }))
    const http = vi.fn(async () => ({}))
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })
    let first: ReturnType<typeof useChatCategories> | undefined
    let second: ReturnType<typeof useChatCategories> | undefined
    const Probe = () => {
      first = useChatCategories('s', false, http)
      second = useChatCategories('s', false, http)
      return null
    }
    const root = createRoot(document.createElement('div'))
    try {
      await act(async () => root.render(createElement(Probe)))
      await act(async () => first!.rename('Work', 'Job'))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(first!.categories.chats).toEqual({ default: { a: 'Job' } })
      expect(second!.categories.chats).toEqual({ default: { a: 'Job' } })
      expect(http).toHaveBeenCalledWith(
        'PUT',
        expect.any(String),
        expect.objectContaining({ changes: { 'chats.categories': { order: ['Job'], chats: { default: { a: 'Job' } } } } })
      )
    } finally {
      setItemSpy.mockRestore()
      act(() => root.unmount())
    }
  })

  it('clears unsent after a successful PUT on partial setItem failure and keeps renames across reconnect and delete (desktop#1296)', async () => {
    const hostKey = 'conduit.chatCategories.partial'
    const unsentKey = `${hostKey}.unsent`
    localStorage.setItem(hostKey, JSON.stringify({ order: ['Work'], chats: { default: { a: 'Work', b: 'Work' } } }))
    let syncedCopy: ChatCategories = { order: ['Work'], chats: { default: { a: 'Work', b: 'Work' } } }
    let offline = false
    const http = vi.fn(async (method: string) => {
      if (method === 'GET') return { values: { 'chats.categories': { value: syncedCopy } } }
      if (offline) throw new Error('offline')
      return {}
    })
    const realSetItem = Storage.prototype.setItem
    // Partial quota failure: the larger categories payload fails while the 1-byte .unsent flag still persists.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === hostKey) throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      return realSetItem.call(this, key, value)
    })
    let control: ReturnType<typeof useChatCategories> | undefined
    const Probe = ({ connected }: { connected: boolean }) => {
      control = useChatCategories('partial', connected, http)
      return null
    }
    const root = createRoot(document.createElement('div'))
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    try {
      await act(async () => root.render(createElement(Probe, { connected: true })))
      await flush()
      http.mockClear()

      // Rename while connected: PUT succeeds with Job and clears the persisted .unsent flag.
      await act(async () => control!.rename('Work', 'Job'))
      await flush()
      expect(http).toHaveBeenCalledWith('PUT', expect.any(String), expect.objectContaining({ changes: { 'chats.categories': { order: ['Job'], chats: { default: { a: 'Job', b: 'Job' } } } } }))
      expect(localStorage.getItem(unsentKey)).toBeNull()

      // Deleting a chat afterward uses in-memory state (keeps Job, drops only b) instead of reverting to stale Work.
      http.mockClear()
      await act(async () => forgetChatCategory('partial', { id: 'b' }, http))
      await flush()
      expect(control!.categories.chats).toEqual({ default: { a: 'Job' } })
      expect(http).toHaveBeenCalledWith('PUT', expect.any(String), expect.objectContaining({ changes: { 'chats.categories': { order: ['Job'], chats: { default: { a: 'Job' } } } } }))
      expect(localStorage.getItem(unsentKey)).toBeNull()

      // Reconnecting after a successful send reads the phone's newer synced copy instead of re-PUTting stale Work.
      syncedCopy = { order: ['Job'], chats: { default: { a: 'Job', p: 'FromPhone' } } }
      http.mockClear()
      await act(async () => root.render(createElement(Probe, { connected: false })))
      await act(async () => root.render(createElement(Probe, { connected: true })))
      await flush()
      expect(http).toHaveBeenCalledWith('GET', expect.any(String))
      expect(http).not.toHaveBeenCalledWith('PUT', expect.any(String), expect.anything())
      expect(control!.categories.chats).toEqual(syncedCopy.chats)

      // Rename while offline with partial setItem failure: reconnect PUTs the new in-memory rename (not stale storage).
      offline = true
      await act(async () => root.render(createElement(Probe, { connected: false })))
      await act(async () => control!.rename('Job', 'Clients'))
      await flush()
      expect(localStorage.getItem(unsentKey)).toBe('1')
      offline = false
      http.mockClear()
      await act(async () => root.render(createElement(Probe, { connected: true })))
      await flush()
      expect(http).toHaveBeenCalledWith(
        'PUT',
        expect.any(String),
        expect.objectContaining({ changes: { 'chats.categories': { order: ['Clients'], chats: { default: { a: 'Clients', p: 'FromPhone' } } } } })
      )
      expect(localStorage.getItem(unsentKey)).toBeNull()
    } finally {
      setItemSpy.mockRestore()
      act(() => root.unmount())
    }
  })

  it('keeps an offline change made under total setItem failure from being overwritten on reconnect (desktop#1296)', async () => {
    const hostKey = 'conduit.chatCategories.totalfail'
    localStorage.setItem(hostKey, JSON.stringify({ order: ['Work'], chats: { default: { a: 'Work' } } }))
    let offline = true
    const http = vi.fn(async (method: string) => {
      if (method === 'GET') return { values: { 'chats.categories': { value: { order: ['Work'], chats: { default: { a: 'Work' } } } } } }
      if (offline) throw new Error('offline')
      return {}
    })
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })
    let control: ReturnType<typeof useChatCategories> | undefined
    const Probe = ({ connected }: { connected: boolean }) => {
      control = useChatCategories('totalfail', connected, http)
      return null
    }
    const root = createRoot(document.createElement('div'))
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    try {
      await act(async () => root.render(createElement(Probe, { connected: false })))
      await act(async () => control!.rename('Work', 'Job'))
      await flush()
      offline = false
      http.mockClear()
      await act(async () => root.render(createElement(Probe, { connected: true })))
      await flush()
      // Sent via PUT (in-memory unsent set), not overwritten by reconnect GET.
      expect(http).toHaveBeenCalledWith('PUT', expect.any(String), expect.objectContaining({ changes: { 'chats.categories': { order: ['Job'], chats: { default: { a: 'Job' } } } } }))
      expect(http).not.toHaveBeenCalledWith('GET', expect.any(String))
      expect(control!.categories.chats).toEqual({ default: { a: 'Job' } })
    } finally {
      setItemSpy.mockRestore()
      act(() => root.unmount())
    }
  })
})
