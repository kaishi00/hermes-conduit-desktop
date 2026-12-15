import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ session: {}, protocol: {}, app: {} }))

const { hostPageHost, hostPageKey } = await import('../src/main/hostPages')

describe('which Hermes serves a host page (issue 1823)', () => {
  const y = 'https://y.example'
  const x = 'https://x.example'

  it("serves a dashboard window's tab by that window's own Hermes, not the one on screen", () => {
    expect(hostPageHost(hostPageKey(x), y, [x])).toBe(x)
    expect(hostPageHost(hostPageKey(y), y, [x])).toBe(y)
  })

  it('serves no Hermes a window does not show', () => {
    expect(hostPageHost(hostPageKey('https://z.example'), y, [x])).toBeNull()
    expect(hostPageHost(hostPageKey(x), null, [])).toBeNull()
  })
})

describe('the per-window host-page routing’s wiring in main (#1873)', () => {
  const main = readFileSync(join(__dirname, '../src/main/index.ts'), 'utf8')

  it('serves a host page through the shown connection or the dashboard window’s kept one, and none without it', () => {
    expect(main).toContain('function hostPageDashboard(key: string): ShownDashboard | null {')
    expect(main).toContain('const url = hostPageHost(key, shownHost, new Set([...dashboardBrowsers.keys(), ...windowHosts.values()]))')
    expect(main).toContain('if (!url) return null')
    // Not always the main window's connection: the shown host reads through `connection`, another window's through
    // its own kept connection, and neither without one.
    expect(main).toContain('const through = url === shownHost ? connection : keptHosts.connection(url)')
    expect(main).toContain(
      'return through ? { url, pageRequest: (path, method, headers, body, signal) => through.pageRequest(path, method, headers, body, signal) } : null'
    )
  })

  it('answers the asking window’s own Hermes, else the one on screen, and is how host pages are served', () => {
    expect(main).toContain('const host = farHost(event.sender.id) ?? shownHost\n    return host ? hostPageKey(host) : null')
    expect(main).toContain('serveHostPages(key => hostPageDashboard(key))')
  })
})
