import { describe, expect, it, vi } from 'vitest'
import { pageColor, pagePrelude, themedPageUrl, withPrelude, type PageTheme } from '../src/shared/pageTheme'

let serve: ((request: { url: string }) => Response) | null = null
vi.mock('electron', () => ({ protocol: { handle: (_scheme: string, handler: typeof serve) => (serve = handler) } }))
const { pageUrl, servePages } = await import('../src/main/pages')

const dark: PageTheme = {
  light: false,
  foreground: '#ffffff',
  mutedForeground: 'rgba(235, 235, 245, 0.6)',
  accent: '#e0ab47',
  border: 'rgba(255, 255, 255, 0.12)',
  card: 'rgba(255, 255, 255, 0.05)',
  background: '#0b0d12'
}

describe('the look a drawn page is told, after the phone', () => {
  it('gives light or dark, Conduit’s colors and GenUI’s names for them, on a transparent background in a message', () => {
    const prelude = pagePrelude(new URL(themedPageUrl('conduit-page://a/', dark, true)).searchParams)
    expect(prelude).toContain('color-scheme:dark')
    expect(prelude).toContain('--foreground:#ffffff')
    expect(prelude).toContain('--muted-foreground:rgba(235, 235, 245, 0.6)')
    expect(prelude).toContain('--accent:#e0ab47')
    expect(prelude).toContain('--card:rgba(255, 255, 255, 0.05)')
    // hermes-genui#105: boards read Hermes Desktop's names.
    for (const name of ['--ui-accent:var(--accent)', '--ui-bg-card:var(--card)', '--ui-stroke-tertiary:var(--border)', '--ui-text-tertiary:var(--muted-foreground)']) {
      expect(prelude).toContain(name)
    }
    expect(prelude).toContain('background:transparent')
  })

  it('gives a page shown on its own the window’s background', () => {
    const prelude = pagePrelude(new URL(themedPageUrl('conduit-page://a/', { ...dark, light: true }, false)).searchParams)
    expect(prelude).toContain('color-scheme:light')
    expect(prelude).toContain('background:#0b0d12')
  })

  it('takes only colors, so nothing can close the style', () => {
    expect(pageColor('#abc')).toBe('#abc')
    expect(pageColor('rgb(1 2 3 / 50%)')).toBe('rgb(1 2 3 / 50%)')
    expect(pageColor('red;}</style><script>')).toBeNull()
    expect(pageColor('color-mix(in srgb, red 50%, blue)')).toBeNull()
    const query = new URLSearchParams({ scheme: 'dark', accent: '#000}</style><script>alert(1)</script>' })
    expect(pagePrelude(query)).not.toContain('<script>')
    expect(pagePrelude(new URLSearchParams())).toBe('')
  })

  it('goes before the page’s own styles, inside its head', () => {
    expect(withPrelude('<!doctype html><html><head><style>a{}</style></head></html>', 'P')).toBe('<!doctype html><html><head>P<style>a{}</style></head></html>')
    expect(withPrelude('<!DOCTYPE html><p>x</p>', 'P')).toBe('<!DOCTYPE html>P<p>x</p>')
    expect(withPrelude('<p>x</p>', 'P')).toBe('P<p>x</p>')
    expect(withPrelude('<header>x</header>', 'P')).toBe('P<header>x</header>')
  })

  it('is added when the page is served with a look, and the address without one serves it as it was', async () => {
    servePages()
    const url = pageUrl('<html><head></head><body>page</body></html>')!
    const themed = await serve!({ url: themedPageUrl(url, dark, true) }).text()
    expect(themed).toMatch(/^<html><head><meta name="viewport"[^>]*><style>:root\{color-scheme:dark/)
    const plain = await serve!({ url }).text()
    expect(plain.startsWith('<html><head></head><body>page')).toBe(true)
  })
})
