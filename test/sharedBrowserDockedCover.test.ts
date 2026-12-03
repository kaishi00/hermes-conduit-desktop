import { describe, expect, it, vi } from 'vitest'

// A docked chat's frame (desktop#1088): the main window covering it gives way with a still picture, and
// typing in the frame keeps the keys from the bot.

const pages = new Map<number, Record<string, unknown>>()
const mainWindow: Record<string, unknown> = {}

vi.mock('electron', () => {
  const session = () => ({
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    setUserAgent: () => undefined,
    getUserAgent: () => 'Mozilla/5.0 Chrome/140 Electron/38',
    protocol: { handle: () => undefined, isProtocolHandled: () => false },
    webRequest: { onBeforeRequest: () => undefined, onCompleted: () => undefined, onErrorOccurred: () => undefined, onBeforeSendHeaders: () => undefined }
  })
  class WebContentsView {
    visible = true
    webContents = {
      id: 900,
      on: () => undefined,
      once: () => undefined,
      isDestroyed: () => false,
      isFocused: () => false,
      focus: vi.fn(),
      setWindowOpenHandler: () => undefined,
      ipc: { on: () => undefined },
      loadURL: async () => undefined,
      getURL: () => 'https://example.com/',
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      getZoomFactor: () => 1,
      capturePage: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AAAA' }),
      session: session()
    }
    setBackgroundColor() {}
    setBounds() {}
    setBorderRadius() {}
    setVisible(visible: boolean) {
      this.visible = visible
    }
  }
  return {
    BrowserWindow: { getAllWindows: () => [mainWindow], fromWebContents: () => mainWindow },
    Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
    WebContentsView,
    app: { getPath: () => '/tmp/conduit-1088', getName: () => 'Conduit' },
    clipboard: {},
    session: { fromPartition: session },
    shell: {},
    webContents: { fromId: (id: number) => pages.get(id) }
  }
})
vi.mock('../src/main/pages', () => ({ openedPageServed: () => false, serveOpenedPages: () => undefined }))

import { SharedBrowser } from '../src/main/sharedBrowser'

const key = 'https://far.example.com\u001fdefault'
const page = (id: number, extra: Record<string, unknown> = {}) => {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const made: Record<string, unknown> = {
    id,
    on: (name: string, listener: (...args: unknown[]) => void) => listeners.set(name, listener),
    once: () => undefined,
    isDestroyed: () => false,
    isFocused: () => false,
    focus: vi.fn(),
    getZoomFactor: () => 1,
    type: (input: string) => listeners.get('before-input-event')?.({}, { type: input }),
    ...extra
  }
  pages.set(id, made)
  return made
}

function docked() {
  const host = page(1)
  Object.assign(mainWindow, { webContents: host, isDestroyed: () => false, contentView: { addChildView: () => undefined, removeChildView: () => undefined }, getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }) })
  const frame = page(7, { hostWebContents: host })
  const onStill = vi.fn()
  const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill })
  browser.open(key, 'https://example.com/')
  browser.frameAt(7, { x: 300, y: 0, width: 900, height: 800, covered: false })
  browser.present(frame as never, key, { x: 400, y: 40, width: 500, height: 700, covered: false })
  return { browser, frame, host, onStill }
}

describe("a docked chat's browser under something of the main window's (desktop#1088)", () => {
  it('gives way with a still picture, the page hidden', async () => {
    const { browser, onStill } = docked()
    const view = (browser as unknown as { spaces: Map<string, { tabs: { view: { visible: boolean } }[] }> }).spaces.get(key)!.tabs[0].view
    expect(view.visible).toBe(true)
    browser.frameAt(7, { x: 300, y: 0, width: 900, height: 800, covered: true })
    await vi.waitFor(() => expect(onStill).toHaveBeenCalledWith(7, key, 'data:image/png;base64,AAAA'))
    expect(view.visible).toBe(false)
    expect(onStill).toHaveBeenCalledTimes(1)
    browser.frameAt(7, { x: 300, y: 0, width: 900, height: 800, covered: false })
    expect(view.visible).toBe(true)
    expect(onStill).toHaveBeenLastCalledWith(7, key, null)
  })

  it("keeps the keys from the bot while someone types in the docked chat", () => {
    const { browser, frame } = docked()
    const hands = browser.hands(key)!
    ;(frame.type as (input: string) => void)('keyDown')
    hands.page.focus()
    expect(hands.contents.focus).not.toHaveBeenCalled()
  })

  it('takes the keys from the docked chat and gives them back to it after', () => {
    const { browser, frame } = docked()
    frame.isFocused = () => true
    const hands = browser.hands(key)!
    hands.page.focus()
    expect(hands.contents.focus).toHaveBeenCalledTimes(1)
    ;(hands.contents as unknown as { isFocused: () => boolean }).isFocused = () => true
    browser.handsDone(key, hands.tabId)
    expect(frame.focus).toHaveBeenCalledTimes(1)
  })
})
