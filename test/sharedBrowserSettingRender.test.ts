import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

beforeAll(() => {
  const store = new Map<string, string>()
  const anything: unknown = new Proxy(() => new Promise(() => undefined), { get: () => anything })
  Object.assign(globalThis, {
    window: Object.assign(globalThis.window ?? {}, { conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : anything) }), addEventListener() {}, removeEventListener() {} }),
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
})

// Desktop#897's second review: where links open is the app's choice, not a bot's.
describe('Settings > Browser', () => {
  const draw = async (bots: { name: string; title: string }[], host: string) => {
    // A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
    const setting = '../src/renderer/src/components/SharedBrowserSetting.tsx'
    const { SharedBrowserSetting } = (await import(/* @vite-ignore */ setting)) as { SharedBrowserSetting: unknown }
    return renderToStaticMarkup(createElement(SharedBrowserSetting as never, { bots, host }))
  }

  it('shows Open links in above a bot’s rows', async () => {
    const html = await draw([{ name: 'furina', title: 'Furina' }], 'http://dashboard.test')
    expect(html).toContain('data-setting="browser.links"')
    expect(html).toContain('data-setting="browser.guard"')
    expect(html.indexOf('browser.links')).toBeLessThan(html.indexOf('browser.guard'))
  })

  it('offers where the header’s Browser button opens, beside the chat first (desktop issue 1155)', async () => {
    const html = await draw([], 'http://dashboard.test')
    expect(html).toContain('data-setting="browser.button"')
    expect(html).toContain('Beside the chat')
    expect(html.indexOf('browser.links')).toBeLessThan(html.indexOf('browser.button'))
  })

  it('keeps Open links in before the bots are read, without a bot’s rows', async () => {
    const html = await draw([], 'http://dashboard.test')
    expect(html).toContain('data-setting="browser.links"')
    expect(html).not.toContain('data-setting="browser.guard"')
    expect(html).not.toContain('data-setting="browser.data"')
  })
})
