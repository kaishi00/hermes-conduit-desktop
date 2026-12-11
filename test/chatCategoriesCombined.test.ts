// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chatCategoryOf,
  filingChat,
  mergedChatCategories,
  mergingChatCategories,
  useChatCategories,
  useListedChatCategories,
  type ChatCategories,
  type ListedChatCategories,
  type ListedRow
} from '../src/renderer/src/state/chatCategories'
import { settle } from './hookHarness'

vi.mock('../src/renderer/src/state/dialogs', () => ({
  ask: async () => true,
  askText: async () => 'Job',
  useFrontDialog: () => null
}))

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: async () => ({ ok: true }) },
  keptGateway: () => ({ http: async () => ({ ok: true }) }),
  GatewayError: class extends Error {}
}))

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

const OWN = 'https://home'
const LAB = 'https://lab'

describe('chat categories across combined dashboards (issue 3899)', () => {
  it("merges each host's names in this host's order, then the names only another has", () => {
    const own: ChatCategories = { order: ['Work', 'Home'], chats: { default: { a: 'Work' } } }
    const lab: ChatCategories = { order: ['Ops'], chats: { ops: { f1: 'work' }, writer: { f2: 'Ops' } } }
    const merged = mergedChatCategories(own, { [LAB]: lab })
    expect(merged.order).toEqual(['Work', 'Home', 'Ops'])
    // Each host's filings under keys of its own, so two hosts' same profile never collide.
    expect(Object.keys(merged.chats).sort()).toEqual(['\u001fdefault', `${LAB}\u001fops`, `${LAB}\u001fwriter`].sort())
    // One spelling per name: this host's.
    expect(merged.chats[`${LAB}\u001fops`]).toEqual({ f1: 'Work' })
    expect(mergedChatCategories(own, {})).toBe(own)
  })

  it("files another host's chat on that host, sends it there, and reads that host's synced copy", async () => {
    const ownHttp = vi.fn(async () => ({ ok: true }))
    const sent: Array<{ host: string; method: string; body?: unknown }> = []
    const otherHttp = vi.fn(async (host: string, method: 'GET' | 'PUT', _path: string, body?: unknown) => {
      sent.push({ host, method, body })
      if (method === 'GET') return { values: { 'chats.categories': { value: { order: ['Ops'], chats: { ops: { f2: 'Ops' } } } } } }
      return { ok: true }
    })
    let listed: ListedChatCategories | undefined
    const Probe = ({ hosts }: { hosts: string[] }) => {
      const own = useChatCategories(OWN, false, ownHttp)
      listed = useListedChatCategories(own, hosts, otherHttp)
      return null
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(Probe, { hosts: [LAB] })))
    await settle()
    const far: ListedRow = { id: 'f1', profile: 'ops', host: LAB }
    expect(otherHttp).toHaveBeenCalledWith(LAB, 'GET', '/api/plugins/conduit_push/conduit-prefs', undefined)
    expect(listed!.categoryOf({ id: 'f2', profile: 'ops', host: LAB })).toBe('Ops')
    expect(listed!.categories.order).toEqual(['Ops'])

    await act(async () => listed!.file(far, 'Work'))
    await settle()
    expect(listed!.categoryOf(far)).toBe('Work')
    // The far host's copy on this computer, the one its own list shows, and its synced copy through its kept connection.
    expect(JSON.parse(localStorage.getItem(`conduit.chatCategories.${LAB}`)!)).toEqual({ order: ['Ops'], chats: { ops: { f2: 'Ops', f1: 'Work' } } })
    expect(sent.at(-1)).toMatchObject({ host: LAB, method: 'PUT', body: { changes: { 'chats.categories': { order: ['Ops'], chats: { ops: { f2: 'Ops', f1: 'Work' } } } } } })
    // This host's filings stay as they were.
    expect(localStorage.getItem(`conduit.chatCategories.${OWN}`)).toBeNull()

    // A rename reaches every host listed.
    await act(async () => listed!.rename('Work', 'Jobs'))
    await settle()
    expect(listed!.categoryOf(far)).toBe('Jobs')
    // So do Move and Delete.
    await act(async () => listed!.move('Jobs', -1, ['Ops', 'Jobs']))
    await settle()
    expect(JSON.parse(localStorage.getItem(`conduit.chatCategories.${LAB}`)!).order[0]).toBe('Jobs')
    await act(async () => listed!.remove('Jobs'))
    await settle()
    expect(listed!.categoryOf(far)).toBeNull()
    expect(sent.at(-1)).toMatchObject({ host: LAB, method: 'PUT', body: { changes: { 'chats.categories': { chats: { ops: { f2: 'Ops' } } } } } })
    act(() => root.unmount())
  })

  it('lays what changed here since the last agreed copy over the host\'s, as the phone does', () => {
    const base: ChatCategories = { order: ['Work'], chats: { default: { a: 'Work', b: 'Work' } } }
    const local: ChatCategories = { order: ['Home', 'Work'], chats: { default: { a: 'Home', c: 'Work' } } }
    const host: ChatCategories = { order: ['Work', 'Desk'], chats: { Default: { a: 'Work', b: 'Work', d: 'Desk' } } }
    // a moved and b taken out here, c filed here, d filed there.
    expect(mergingChatCategories(local, base, host)).toEqual({ order: ['Home', 'Work'], chats: { Default: { a: 'Home', c: 'Work', d: 'Desk' } } })
    expect(mergingChatCategories(base, base, host)).toEqual(host)
    // One profile spelled two ways here and in the agreed copy is merged once, keeping what nobody changed.
    expect(
      mergingChatCategories({ order: [], chats: { Default: { a: 'Work', e: 'Home' } } }, { order: [], chats: { default: { a: 'Work' } } }, { order: [], chats: { default: { a: 'Work' } } })
    ).toEqual({ order: [], chats: { default: { a: 'Work', e: 'Home' } } })
  })

  it('sends a change left unsent across a relaunch over the host\'s copy, keeping filings made elsewhere', async () => {
    // Agreed with the lab on f2; then f1 was filed here and never sent.
    localStorage.setItem(`conduit.chatCategories.${LAB}.base`, JSON.stringify({ order: [], chats: { ops: { f2: 'Ops' } } }))
    localStorage.setItem(`conduit.chatCategories.${LAB}`, JSON.stringify({ order: [], chats: { ops: { f1: 'Work', f2: 'Ops' } } }))
    localStorage.setItem(`conduit.chatCategories.${LAB}.unsent`, '1')
    const sent: unknown[] = []
    const otherHttp = vi.fn(async (_host: string, method: 'GET' | 'PUT', _path: string, body?: unknown) => {
      if (method === 'GET') return { values: { 'chats.categories': { value: { order: [], chats: { ops: { f2: 'Ops', f3: 'Desk' } } } } } }
      sent.push(body)
      return { ok: true }
    })
    let listed: ListedChatCategories | undefined
    const Probe = () => {
      const own = useChatCategories(OWN, false, async () => ({ ok: true }))
      listed = useListedChatCategories(own, [LAB], otherHttp)
      return null
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(Probe)))
    await settle()
    expect(sent.at(-1)).toMatchObject({ changes: { 'chats.categories': { chats: { ops: { f1: 'Work', f2: 'Ops', f3: 'Desk' } } } } })
    expect(listed!.categoryOf({ id: 'f3', profile: 'ops', host: LAB })).toBe('Desk')
    expect(localStorage.getItem(`conduit.chatCategories.${LAB}.unsent`)).toBeNull()
    act(() => root.unmount())
  })

  it("lays a filing made before another host's copy comes over that copy", async () => {
    let answer: (value: unknown) => void = () => {}
    const sent: unknown[] = []
    const otherHttp = vi.fn((_host: string, method: 'GET' | 'PUT', _path: string, body?: unknown) => {
      if (method === 'GET') return new Promise(resolve => (answer = resolve))
      sent.push(body)
      return Promise.resolve({ ok: true })
    })
    let listed: ListedChatCategories | undefined
    const Probe = () => {
      const own = useChatCategories(OWN, false, async () => ({ ok: true }))
      listed = useListedChatCategories(own, [LAB], otherHttp)
      return null
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(Probe)))
    const far: ListedRow = { id: 'f1', profile: 'ops', host: LAB }
    await act(async () => listed!.file(far, 'Work'))
    expect(listed!.categoryOf(far)).toBe('Work')
    expect(sent).toEqual([])
    await act(async () => answer({ values: { 'chats.categories': { value: { order: ['Ops'], chats: { ops: { f2: 'Ops' } } } } } }))
    await settle()
    expect(listed!.categoryOf(far)).toBe('Work')
    expect(listed!.categoryOf({ id: 'f2', profile: 'ops', host: LAB })).toBe('Ops')
    expect(sent.at(-1)).toMatchObject({ changes: { 'chats.categories': { order: ['Ops'], chats: { ops: { f2: 'Ops', f1: 'Work' } } } } })
    act(() => root.unmount())
  })

  it("reads another host's copy again before a filing goes, after its first read failed", async () => {
    let gets = 0
    const sent: unknown[] = []
    const otherHttp = vi.fn(async (_host: string, method: 'GET' | 'PUT', _path: string, body?: unknown) => {
      if (method === 'GET') {
        gets += 1
        if (gets === 1) throw new Error('down')
        return { values: { 'chats.categories': { value: { order: ['Ops'], chats: { ops: { f2: 'Ops' } } } } } }
      }
      sent.push(body)
      return { ok: true }
    })
    let listed: ListedChatCategories | undefined
    const Probe = () => {
      const own = useChatCategories(OWN, false, async () => ({ ok: true }))
      listed = useListedChatCategories(own, [LAB], otherHttp)
      return null
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(Probe)))
    await settle()
    expect(gets).toBe(1)
    const far: ListedRow = { id: 'f1', profile: 'ops', host: LAB }
    await act(async () => listed!.file(far, 'Work'))
    await settle()
    expect(gets).toBe(2)
    // f2, filed on the phone, stays on the host.
    expect(sent.at(-1)).toMatchObject({ changes: { 'chats.categories': { chats: { ops: { f1: 'Work', f2: 'Ops' } } } } })
    expect(listed!.categoryOf({ id: 'f2', profile: 'ops', host: LAB })).toBe('Ops')
    act(() => root.unmount())
  })

  it("heads another host's chats under the same names, files them from their menu, and narrows by Filter › Dashboards", async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const earlier = Date.now() - 3 * 86_400_000
    const rows = [
      { id: 'a', title: 'Home plan', activeAt: earlier, pinned: false },
      { id: 'b', title: 'Home loose', activeAt: earlier - 1000, pinned: false }
    ]
    const otherRows = [
      { host: LAB, id: 'f1', title: 'Lab plan', activeAt: earlier - 500, pinned: false, profile: 'ops' },
      { host: LAB, id: 'f2', title: 'Lab loose', activeAt: earlier - 2000, pinned: false, profile: 'ops' }
    ]
    let own: ChatCategories = { order: ['Work'], chats: { default: { a: 'Work' } } }
    let lab: ChatCategories = { order: [], chats: { ops: { f1: 'work' } } }
    const file = vi.fn((row: ListedRow, name: string | null) => {
      if (row.host) lab = filingChat(lab, row, name)
      else own = filingChat(own, row, name)
    })
    const control = (): ListedChatCategories => ({
      categories: mergedChatCategories(own, { [LAB]: lab }),
      categoryOf: row => chatCategoryOf(row.host ? lab : own, row),
      file,
      rename: vi.fn(),
      remove: vi.fn(),
      move: vi.fn()
    })
    const props = () => ({
      rows,
      otherRows,
      searchScope: OWN,
      badgeFor: (url: string) => ({ letter: url === LAB ? 'L' : 'H', color: '#888', name: url === LAB ? 'Lab' : 'Home' }),
      marks: { stars: [], seen: {}, baseline: Date.now() + 1, unread: [] },
      error: null,
      selectedId: null,
      runningIds: new Set<string>(),
      onSelect: () => {},
      onNewChat: () => {},
      onPin: async () => true,
      onPinOther: async () => true,
      otherWaitingKeys: new Set([`${LAB}\nf1`]),
      categories: control()
    })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(ChatList as never, props() as never)))
    const titles = () => [...host.querySelectorAll('.row-wrap')].map(el => (el.textContent?.includes('Lab plan') ? 'Lab plan' : el.textContent?.includes('Lab loose') ? 'Lab loose' : el.textContent?.includes('Home plan') ? 'Home plan' : 'Home loose'))
    // One Work heading holds this host's chat and the lab's, then the rest by day.
    expect([...host.querySelectorAll('button.sect')].map(b => b.textContent)).toEqual(['Work', 'Previous 7 days'])
    expect(titles().slice(0, 2)).toEqual(['Home plan', 'Lab plan'])
    // Folded, the heading still counts the lab's chat that waits on the user.
    const work = () => [...host.querySelectorAll('button.sect')].find(b => b.textContent?.startsWith('Work')) as HTMLButtonElement
    act(() => work().click())
    expect(work().closest('.sect-head')?.textContent).toContain('1 to approve')
    act(() => work().click())

    act(() => ([...host.querySelectorAll('button.sect')].find(b => b.textContent === 'Previous 7 days') as HTMLButtonElement).click())
    // The lab's chat files from its own menu, on its host.
    const loose = [...host.querySelectorAll('.row-wrap')].find(el => el.textContent?.includes('Lab loose'))!
    act(() => loose.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 })))
    act(() => ([...host.querySelectorAll('[role=menuitem]')].find(b => b.textContent?.startsWith('Category')) as HTMLButtonElement).click())
    act(() => ([...host.querySelectorAll('[role=menuitemradio]')].find(b => b.textContent?.startsWith('Work')) as HTMLButtonElement).click())
    expect(file).toHaveBeenCalledWith(expect.objectContaining({ id: 'f2', host: LAB }), 'Work')

    // Filter › Dashboards: this one and the lab; the lab alone lists only its chats.
    act(() => root.render(createElement(ChatList as never, props() as never)))
    act(() => host.querySelector<HTMLButtonElement>('.filter-button')!.click())
    const heads = [...host.querySelectorAll('.filter-head')].map(el => el.textContent)
    expect(heads).toContain('Dashboards')
    const choices = [...host.querySelectorAll('[role=menuitemcheckbox]')].map(el => el.querySelector('.filter-label')?.textContent)
    expect(choices).toEqual(expect.arrayContaining(['Home', 'Lab']))
    act(() => ([...host.querySelectorAll('[role=menuitemcheckbox]')].find(el => el.querySelector('.filter-label')?.textContent === 'Lab') as HTMLButtonElement).click())
    expect(titles().sort()).toEqual(['Lab loose', 'Lab plan'])
    expect(host.querySelector('.filter-active-chip')?.textContent).toBe('Lab')
    act(() => root.unmount())
    localStorage.clear()
  })
})
