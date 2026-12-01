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
    const tab = { id: 't1', view: null, url: 'https://cabins.example/', title: '', loading: true, byBot: false, ready: false }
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
      expect(onNote).toHaveBeenCalledWith(key, 'This page is still loading. Try Mark again once it’s in.')
      expect(onMarking).not.toHaveBeenCalled()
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
