import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-982', getName: () => 'Conduit' },
  clipboard: {},
  session: { fromPartition: () => ({}) },
  shell: {}
}))

import { SharedBrowser } from '../src/main/sharedBrowser'

const key = 'https://hermes.example.com\u001fdefault'
const place = { x: 0, y: 0, width: 640, height: 480, covered: false }

const contents = (id: number) => ({ id, on: vi.fn(), once: vi.fn(), isDestroyed: () => false }) as never

describe('a window with the browser panel open', () => {
  it('counts even when another window holds the page', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill: vi.fn() })
      const first = contents(1)
      const second = contents(2)
      browser.present(first, key, place)
      vi.setSystemTime(1_001)
      browser.present(second, key, place)
      expect(browser.hasPanel(1, key)).toBe(true)
      expect(browser.hasPanel(2, key)).toBe(true)
      // The newest panel holds the page; the older one still shows the browser.
      expect(browser.presents(1, key)).toBe(false)
      expect(browser.presents(2, key)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Mark on a page that never comes in (#899)', () => {
  /** A browser with one tab on screen, its page still coming. */
  function loading() {
    const onNote = vi.fn()
    const onMarking = vi.fn()
    const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill: vi.fn(), onNote, onMarking })
    const tab = { id: 't1', view: null, url: 'https://cabins.example/', title: '', loading: true, byBot: false, ready: false, error: undefined as string | undefined }
    ;(browser as unknown as { spaces: Map<string, unknown> }).spaces.set(key, {
      key, tabs: [tab], activeId: 't1', presenters: new Map(), windowContents: null, attached: null, working: false, paused: false, still: null, holder: null
    })
    return { browser, tab, onNote, onMarking }
  }

  it('says the page is still loading once the wait runs out, instead of doing nothing', async () => {
    vi.useFakeTimers()
    try {
      const { browser, onNote, onMarking } = loading()
      browser.command(key, { kind: 'mark', tabId: 't1', on: true })
      await vi.advanceTimersByTimeAsync(2_900)
      expect(onNote).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(200)
      expect(onNote).toHaveBeenCalledWith(key, 'This page is still loading. Try Mark again once it’s in.', 'loading')
      expect(onMarking).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing for a page that stopped loading without coming in: its error line says what happened', async () => {
    vi.useFakeTimers()
    try {
      const { browser, tab, onNote, onMarking } = loading()
      // The load failed, or the page's process went: not loading, never ready, and its error says so.
      tab.loading = false
      tab.error = 'This page couldn’t be opened.'
      browser.command(key, { kind: 'mark', tabId: 't1', on: true })
      await vi.advanceTimersByTimeAsync(3_100)
      expect(onNote).not.toHaveBeenCalled()
      expect(onMarking).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks for a reload when a page stopped loading with no error (Stop, a navigation cut short)', async () => {
    vi.useFakeTimers()
    try {
      const { browser, tab, onNote, onMarking } = loading()
      tab.loading = false
      browser.command(key, { kind: 'mark', tabId: 't1', on: true })
      await vi.advanceTimersByTimeAsync(3_100)
      expect(onNote).toHaveBeenCalledWith(key, 'This page didn’t finish loading. Reload it, then try Mark.', 'loading')
      expect(onMarking).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing over an error line that came while the page was still loading (a refused address typed meanwhile)', async () => {
    vi.useFakeTimers()
    try {
      const { browser, tab, onNote } = loading()
      tab.error = 'A page here can’t open that address.'
      browser.command(key, { kind: 'mark', tabId: 't1', on: true })
      await vi.advanceTimersByTimeAsync(3_100)
      expect(onNote).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing when the user moved to another tab meanwhile', async () => {
    vi.useFakeTimers()
    try {
      const { browser, onNote } = loading()
      browser.command(key, { kind: 'mark', tabId: 't1', on: true })
      ;(browser as unknown as { spaces: Map<string, { activeId: string | null }> }).spaces.get(key)!.activeId = 't2'
      await vi.advanceTimersByTimeAsync(3_100)
      expect(onNote).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a reloaded tab's title (#899)", () => {
  /** A tab wired to a stand-in page: its events by name, and what its document.title answers. */
  function wired(title: string, url: string, reads = 'Chromium') {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    // Every listener an event has runs, as Electron's would.
    const handlers = { get: (name: string) => (...args: unknown[]) => (listeners.get(name) ?? []).forEach(handler => handler(...args)) }
    let agent = 'Chromium'
    const contents = {
      id: 7,
      isDestroyed: () => false,
      on: (name: string, handler: (...args: unknown[]) => void) => listeners.set(name, [...(listeners.get(name) ?? []), handler]),
      getURL: () => url,
      getTitle: () => title || url,
      session: { getUserAgent: () => 'Chromium' },
      getUserAgent: () => agent,
      setUserAgent: vi.fn((ua: string) => {
        agent = ua
      }),
      reload: vi.fn(),
      executeJavaScript: vi.fn(async (code: string) => (code === 'navigator.userAgent' ? reads : title)),
      setWindowOpenHandler: vi.fn(),
      ipc: { on: vi.fn() },
      navigationHistory: { canGoBack: () => false, canGoForward: () => false }
    }
    const onState = vi.fn()
    const browser = new SharedBrowser({ onState, onHere: vi.fn(), onStill: vi.fn() })
    const tab = { id: 't1', view: { webContents: contents }, url, title: '', loading: true, byBot: false, ready: true, document: 1 }
    const space = { key, tabs: [tab], activeId: 't1', presenters: new Map(), windowContents: null, attached: null, working: false, paused: false, still: null, holder: null }
    ;(browser as unknown as { spaces: Map<string, unknown> }).spaces.set(key, space)
    ;(browser as unknown as { wire: (...args: unknown[]) => void }).wire(space, tab, contents)
    return { handlers, tab, contents, browser }
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }

  it("reads the page's own title, even when its address holds it", async () => {
    const { handlers, tab } = wired('about', 'https://cabins.example/about')
    handlers.get('did-stop-loading')!()
    await settle()
    expect(tab.title).toBe('about')
  })

  it('names a page a redirect brought to Google\'s sign-in once it has loaded, and loads it again', async () => {
    const { handlers, contents } = wired('Sign in', 'https://accounts.google.com/v3/signin/identifier')
    handlers.get('did-start-navigation')!({ isMainFrame: true, isSameDocument: false, url: 'https://example.com/sign-in' })
    handlers.get('did-redirect-navigation')!({ isMainFrame: true, url: 'https://accounts.google.com/v3/signin/identifier' })
    expect(contents.setUserAgent).not.toHaveBeenCalled()
    handlers.get('did-stop-loading')!()
    await settle()
    expect(contents.getUserAgent()).toMatch(/Firefox/)
    expect(contents.reload).toHaveBeenCalledTimes(1)
  })

  it('takes no title from a page with none', async () => {
    const { handlers, tab } = wired('', 'https://cabins.example/about')
    handlers.get('did-stop-loading')!()
    await settle()
    expect(tab.title).toBe('')
  })
})

describe("a page laid beside another dashboard's chat docked in the main window (desktop#1088)", () => {
  it("is moved to where the frame sits and scaled by each page's zoom", async () => {
    const { pageBounds } = await import('../src/main/sharedBrowser')
    const frame = { x: 300, y: 40, width: 900, height: 700, covered: false }
    // The panel's place in the docked chat's page, moved by the frame's place in the window's.
    expect(pageBounds({ x: 500, y: 50, width: 400, height: 600, covered: false }, { pageZoom: 1, windowZoom: 1, frame })).toEqual({ x: 800, y: 90, width: 400, height: 600 })
    expect(pageBounds({ x: 500, y: 50, width: 400, height: 600, covered: false }, { pageZoom: 1.25, windowZoom: 1.25, frame })).toEqual({ x: 1000, y: 113, width: 500, height: 750 })
    // A window's own page: only its zoom.
    expect(pageBounds({ x: 10, y: 20, width: 300, height: 200, covered: false }, { pageZoom: 1.5, windowZoom: 1.5, frame: null })).toEqual({ x: 15, y: 30, width: 450, height: 300 })
  })

  it('stays inside the frame, and shows nothing when none of it would', async () => {
    const { pageBounds } = await import('../src/main/sharedBrowser')
    const frame = { x: 300, y: 40, width: 900, height: 700, covered: false }
    expect(pageBounds({ x: 600, y: 0, width: 600, height: 800, covered: false }, { pageZoom: 1, windowZoom: 1, frame })).toEqual({ x: 900, y: 40, width: 300, height: 700 })
    expect(pageBounds({ x: 950, y: 0, width: 300, height: 300, covered: false }, { pageZoom: 1, windowZoom: 1, frame })).toBeNull()
    expect(pageBounds({ x: 0, y: 0, width: 0, height: 300, covered: false }, { pageZoom: 1, windowZoom: 1, frame: null })).toBeNull()
  })
})
