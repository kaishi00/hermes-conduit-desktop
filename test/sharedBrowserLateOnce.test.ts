import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../src/shared/ipc'
import { browserKey } from '../src/shared/sharedBrowser'
import type { UserAsk } from '../src/main/sharedBrowserApp'

// Desktop issue 861: a late "Allow once" is for the chat it was asked in, and only while that chat is on screen.

const fake = vi.hoisted(() => ({ browser: null as null | Record<string, ReturnType<typeof vi.fn>> }))
const handlers = new Map<string, (...args: never[]) => unknown>()
const sent: { to: number; channel: string; payload: unknown }[] = []

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-861', getName: () => 'Conduit', on: vi.fn() },
  clipboard: {},
  ipcMain: {
    handle: (channel: string, handler: (...args: never[]) => unknown) => handlers.set(channel, handler),
    on: (channel: string, handler: (...args: never[]) => unknown) => handlers.set(channel, handler)
  },
  session: { fromPartition: () => ({}) },
  shell: {},
  webContents: {
    fromId: (id: number) => (id === 1 || id === 2 ? { isDestroyed: () => false, send: (channel: string, payload: unknown) => sent.push({ to: id, channel, payload }) } : null)
  }
}))

vi.mock('../src/main/sharedBrowserWindows', () => ({ createBrowserWindow: vi.fn() }))

vi.mock('../src/main/sharedBrowser', () => ({
  SharedBrowser: class {
    state = vi.fn()
    hasPanel = vi.fn()
    presents = vi.fn()
    openForBot = vi.fn()
    active = vi.fn()
    hands = vi.fn()
    paused = vi.fn(() => false)
    marking = vi.fn(() => false)
    command = vi.fn()
    handsDone = vi.fn()
    setWorking = vi.fn()
    setAsking = vi.fn()
    closeAll = vi.fn()
    focusRequests: unknown
    constructor() {
      fake.browser = this as unknown as Record<string, ReturnType<typeof vi.fn>>
    }
  }
}))

// The page's press: a checkout button the guard holds, put to the guard as the real driver does.
const PLACE_ORDER = { mode: 'click', label: 'Place order', control: 'button', submits: true, writes: false, pays: false, site: 'shop.example.com', url: 'https://shop.example.com/checkout', title: 'Checkout' }

vi.mock('../src/main/sharedBrowserHands', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/main/sharedBrowserHands')>()
  return {
    ...actual,
    actOnPage: vi.fn(async (_page: unknown, _action: unknown, _signal: unknown, guard: (press: unknown, target: string, typed?: string) => Promise<{ refuse?: unknown }>) => {
      const held = await guard(PLACE_ORDER, 'Place order', undefined)
      return held.refuse ?? { success: true, acted: 'clicked Place order' }
    })
  }
})

import { installSharedBrowser } from '../src/main/sharedBrowserApp'

const HOST = 'https://hermes.example.com'
const key = browserKey(HOST, 'default')
const pageOf = (id: number) => ({ sender: { id, once: vi.fn() } })
const showChat = (id: number, sessionId: string) => handlers.get(IPC.browserChat)!(pageOf(id) as never, { sessionId, key } as never)
const closeChat = (id: number) => handlers.get(IPC.browserChat)!(pageOf(id) as never, {} as never)

let asks: { sessionId: string; answer: (result: Record<string, unknown> | null) => void }[] = []
let app: ReturnType<typeof installSharedBrowser>

let n = 0
const press = async (sessionId: string) => {
  const reply = (await app.request(HOST, 'preview.act', { action: 'click', ref: 'e1', session_id: sessionId }, `${sessionId}-${++n}`)) as { value: string }
  return JSON.parse(reply.value) as Record<string, unknown>
}

/** A press the user doesn't answer before the bot stops waiting. */
const heldPress = async (sessionId: string) => {
  const result = press(sessionId)
  await vi.advanceTimersByTimeAsync(30_000)
  return result
}

beforeEach(() => {
  vi.useFakeTimers()
  handlers.clear()
  sent.length = 0
  asks = []
  app = installSharedBrowser({
    ask: (_host, sessionId): UserAsk => {
      let answer!: (result: Record<string, unknown> | null) => void
      const promise = new Promise<Record<string, unknown> | null>(resolve => (answer = resolve))
      asks.push({ sessionId, answer })
      return { id: `ask-${asks.length}`, answer: promise, withdraw: () => answer(null) }
    }
  })
  const browser = fake.browser!
  browser.state.mockReturnValue({ key, tabs: [{ id: 't', url: PLACE_ORDER.url, title: 'Checkout' }], activeId: 't', inWindow: false, working: false, paused: false })
  browser.hasPanel.mockReturnValue(true)
  browser.presents.mockReturnValue(true)
  browser.active.mockReturnValue({ tabId: 't', url: PLACE_ORDER.url, title: 'Checkout', contents: {} })
  browser.hands.mockReturnValue({ tabId: 't', contents: {}, page: { who: 'Shopper' } })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a late Allow once (desktop issue 861)', () => {
  it('lets only the chat it was asked in through, and another chat with the bot is asked for its own', async () => {
    showChat(1, 's-1')
    showChat(2, 's-2')
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    expect(asks.map(a => a.sessionId)).toEqual(['s-1'])

    asks[0].answer({ choice: 'once' })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.filter(s => s.channel === IPC.browserGoAhead).map(s => s.to)).toEqual([1])

    // The other chat's identical press is held and asked about, not let through on s-1's Allow.
    expect(await heldPress('s-2')).toMatchObject({ success: false })
    expect(asks.map(a => a.sessionId)).toEqual(['s-1', 's-2'])

    // s-1's retry goes in unasked, once.
    expect(await press('s-1')).toMatchObject({ success: true })
    expect(asks).toHaveLength(2)
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    expect(asks).toHaveLength(3)
  })

  it("answers the bot's own retry that is waiting on the same card, with no go-ahead and no once armed", async () => {
    showChat(1, 's-1')
    // The first press is held and the bot stops waiting before the answer.
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    expect(asks).toHaveLength(1)

    // The bot asks again for the same press: it waits on that same card, not a second one.
    const retry = press('s-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(asks).toHaveLength(1)

    asks[0].answer({ choice: 'once' })
    await vi.advanceTimersByTimeAsync(0)

    // The waiting retry goes in through the answer itself. No go-ahead is sent: the press happens here.
    expect(await retry).toMatchObject({ success: true })
    expect(sent.filter(s => s.channel === IPC.browserGoAhead)).toEqual([])

    // Nothing was armed for later: the next press is put to the user again.
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    expect(asks).toHaveLength(2)
  })

  it('keeps no once when the chat that was asked is gone before the answer', async () => {
    showChat(1, 's-1')
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    closeChat(1)

    asks[0].answer({ choice: 'once' })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.filter(s => s.channel === IPC.browserGoAhead)).toEqual([])

    // The chat back on screen is asked again: nothing was armed while nobody could hear the go-ahead.
    showChat(1, 's-1')
    expect(await heldPress('s-1')).toMatchObject({ success: false })
    expect(asks).toHaveLength(2)
  })
})
