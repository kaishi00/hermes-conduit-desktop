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
