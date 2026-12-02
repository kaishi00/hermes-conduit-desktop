import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../src/shared/ipc'
import { browserKey } from '../src/shared/sharedBrowser'

// desktop#1088: a chat from another dashboard, docked in the main window, lays its bot's browser beside it.
const fake = vi.hoisted(() => ({ browser: null as null | Record<string, ReturnType<typeof vi.fn>> }))
const handlers = new Map<string, (...args: never[]) => unknown>()
const mainPage = { id: 10, isDestroyed: () => false }
const docked = { id: 20, isDestroyed: () => false, hostWebContents: mainPage, on: vi.fn(), once: vi.fn() }
const stray = { id: 30, isDestroyed: () => false, hostWebContents: null, once: vi.fn() }

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: mainPage }], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-1059', getName: () => 'Conduit', on: vi.fn() },
  clipboard: {},
  ipcMain: {
    handle: (channel: string, handler: (...args: never[]) => unknown) => handlers.set(channel, handler),
    on: (channel: string, handler: (...args: never[]) => unknown) => handlers.set(channel, handler)
  },
  session: { fromPartition: () => ({}) },
  shell: {},
  webContents: { fromId: (id: number) => (id === 20 ? docked : id === 30 ? stray : null) }
}))

vi.mock('../src/main/sharedBrowserWindows', () => ({ createBrowserWindow: vi.fn() }))

vi.mock('../src/main/sharedBrowser', () => ({
  SharedBrowser: class {
    present = vi.fn()
    frameAt = vi.fn()
    forget = vi.fn()
    closeAll = vi.fn()
    focusRequests: unknown
    constructor() {
      fake.browser = this as unknown as Record<string, ReturnType<typeof vi.fn>>
    }
  }
}))

import { installSharedBrowser } from '../src/main/sharedBrowserApp'

const key = browserKey('https://far.example.com', 'default')
const at = { x: 300, y: 40, width: 900, height: 700, covered: false }

describe("a docked chat's browser beside it", () => {
  beforeEach(() => {
    handlers.clear()
    installSharedBrowser()
  })

  it("takes a docked chat's panel, and its frame's place from the window holding it", () => {
    const present = handlers.get(IPC.browserPresent) as (...args: unknown[]) => void
    present({ sender: docked }, key, { x: 500, y: 50, width: 400, height: 600, covered: false }, 'Furina')
    expect(fake.browser!.present).toHaveBeenCalledWith(docked, key, expect.objectContaining({ x: 500, width: 400 }), 'Furina', false)
    const frameAt = handlers.get(IPC.browserFrameAt) as (...args: unknown[]) => void
    frameAt({ sender: mainPage }, 20, at)
    expect(fake.browser!.frameAt).toHaveBeenCalledWith(20, at)
    // A reloaded chat shows nothing until it says so again; a move within its page keeps it.
    const navigated = docked.on.mock.calls.find(([event]) => event === 'did-start-navigation')?.[1] as (navigation: unknown) => void
    navigated({ isMainFrame: true, isSameDocument: true })
    expect(fake.browser!.forget).not.toHaveBeenCalled()
    navigated({ isMainFrame: true, isSameDocument: false })
    expect(fake.browser!.forget).toHaveBeenCalledWith(20)
    // Gone with its frame.
    const gone = docked.once.mock.calls.find(([event]) => event === 'destroyed')?.[1] as () => void
    gone()
    expect(fake.browser!.frameAt).toHaveBeenLastCalledWith(20, null)
    expect(fake.browser!.forget).toHaveBeenCalledWith(20)
  })

  it("hears a frame's place only from the page holding it, and no panel from a page that isn't the app's", () => {
    const frameAt = handlers.get(IPC.browserFrameAt) as (...args: unknown[]) => void
    frameAt({ sender: { id: 99 } }, 20, at)
    frameAt({ sender: mainPage }, 30, at)
    frameAt({ sender: mainPage }, 'twenty', at)
    expect(fake.browser!.frameAt).not.toHaveBeenCalled()
    const present = handlers.get(IPC.browserPresent) as (...args: unknown[]) => void
    present({ sender: stray }, key, at, 'Furina')
    expect(fake.browser!.present).not.toHaveBeenCalled()
  })
})
