import { describe, expect, it, vi } from 'vitest'

const openExternal = vi.fn((_url: string) => Promise.resolve())
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-1143', getName: () => 'Conduit' },
  clipboard: {},
  session: { fromPartition: () => ({}) },
  shell: { openExternal: (url: string) => openExternal(url) }
}))

import { passkeyNote, SharedBrowser } from '../src/main/sharedBrowser'
import { PASSKEY_WAITING_MESSAGE } from '../src/preload/passkeyPage'

const key = 'https://hermes.example.com\u001fdefault'

/** A browser with two tabs, the first on screen. */
function browsing(url = 'https://appleid.apple.com/sign-in') {
  const onNote = vi.fn()
  const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill: vi.fn(), onNote })
  const tabs = [
    { id: 't1', view: null as unknown, url, title: '', loading: false, byBot: false },
    { id: 't2', view: null as unknown, url: 'https://github.com/login', title: '', loading: false, byBot: false }
  ]
  const space = { key, tabs, activeId: 't1', presenters: new Map(), windowContents: null, attached: null, working: false, paused: false, still: null, holder: null }
  ;(browser as unknown as { spaces: Map<string, unknown> }).spaces.set(key, space)
  return { browser, tabs, space, onNote }
}

/** A tab's page as wire() hears it: what it listens for, by name. */
function page(id: number) {
  const ipc = new Map<string, () => void>()
  const contents = {
    id,
    on: vi.fn(),
    once: vi.fn(),
    ipc: { on: (name: string, listener: () => void) => ipc.set(name, listener) },
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => false,
    getURL: () => '',
    session: { getUserAgent: () => 'Mozilla/5.0 Chrome/152.0.0.0' }
  }
  return { contents, ipc }
}

describe("a passkey request in the shared browser where none can open (desktop#1143)", () => {
  it('puts the passkey note under the bar for the tab on screen', () => {
    const { browser, tabs, space, onNote } = browsing()
    const { contents, ipc } = page(7)
    tabs[0].view = { webContents: contents }
    ;(browser as unknown as { wire: (space: unknown, tab: unknown, contents: unknown) => void }).wire(space, tabs[0], contents)
    ipc.get(PASSKEY_WAITING_MESSAGE)?.()
    expect(onNote).toHaveBeenCalledWith(key, passkeyNote(), 'passkey')
  })

  it("says nothing for a tab that isn't on screen", () => {
    const { browser, tabs, space, onNote } = browsing()
    const { contents, ipc } = page(8)
    tabs[1].view = { webContents: contents }
    ;(browser as unknown as { wire: (space: unknown, tab: unknown, contents: unknown) => void }).wire(space, tabs[1], contents)
    ipc.get(PASSKEY_WAITING_MESSAGE)?.()
    expect(onNote).not.toHaveBeenCalled()
  })

  it("opens the tab's page in the user's own browser from the note", () => {
    openExternal.mockClear()
    const { browser } = browsing()
    browser.command(key, { kind: 'outside', tabId: 't1' })
    expect(openExternal).toHaveBeenCalledWith('https://appleid.apple.com/sign-in')
  })

  it('opens nothing that is not a web page', () => {
    openExternal.mockClear()
    const { browser } = browsing('file:///etc/passwd')
    browser.command(key, { kind: 'outside', tabId: 't1' })
    expect(openExternal).not.toHaveBeenCalled()
  })
})

describe('the passkey note on a page Hermes drew (desktop#1148 review)', () => {
  it('is not shown: the page has no address to open in a browser', () => {
    const { browser, tabs, space, onNote } = browsing('conduit-page://abc/index.html')
    const { contents, ipc } = page(9)
    tabs[0].view = { webContents: contents }
    ;(browser as unknown as { wire: (space: unknown, tab: unknown, contents: unknown) => void }).wire(space, tabs[0], contents)
    ipc.get(PASSKEY_WAITING_MESSAGE)?.()
    expect(onNote).not.toHaveBeenCalled()
  })
})
