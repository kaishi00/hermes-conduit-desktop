import { describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { genuiPresentation, genuiWindowPolicy } from '../src/main/genuiPresentation'
import { MAX_GENUI_PAGE_BYTES } from '../src/main/genuiPageResponse'

const original = { html: '<html><head>\n<meta http-equiv="Content-Security-Policy" content="policy">\n</head>\n<body><script>exact()</script></body></html>', csp: 'policy', boardVersion: 1 }
const theme = { light: true, foreground: '#112233', mutedForeground: '#445566', accent: '#abc', border: 'rgb(12, 34, 56)', card: '#eee', background: '#fff' }

describe('GenUI presentation after response validation', () => {
  it('maps host colors and Hermes aliases without changing script, data or CSP', () => {
    const r = genuiPresentation(original, theme, true)
    expect(r.dark).toBe(false)
    expect(r.page.csp).toBe(original.csp)
    expect(r.page.html).toContain('color-scheme:light;--foreground:#112233;--muted-foreground:#445566;--ui-text-tertiary:var(--muted-foreground);--accent:#abc;--ui-accent:var(--accent)')
    expect(r.page.html).toContain('--border:rgb(12, 34, 56);--ui-stroke-tertiary:var(--border);--card:#eee;--ui-bg-card:var(--card);--background:#fff')
    expect(r.page.html.replace(/<style id="conduit-genui-theme">[^<]*<\/style>\n/, '')).toBe(original.html)
  })
  it('explicit dark overrides light fallback', () => expect(genuiPresentation(original, { light: false }, false).page.html).toContain('color-scheme:dark'))
  it('absent or invalid scheme follows native fallback', () => {
    expect(genuiPresentation(original, undefined, true).page.html).toContain('color-scheme:dark')
    expect(genuiPresentation(original, { light: 'dark' }, false).page.html).toContain('color-scheme:light')
  })
  it.each(['red;display:none', '</style><script>evil()</script>', 'url(https://example.invalid)', 'rgb(1,2,3)\n', '#'.repeat(100)])('ignores unsafe color %s', accent => {
    const r = genuiPresentation(original, { ...theme, accent }, false)
    expect(r.page.html).not.toContain('--accent:')
    expect(r.page.html).toContain('--foreground:#112233')
  })
  it('uses original page when the host stylesheet would exceed the producer limit', () => {
    const page = { ...original, html: original.html + 'a'.repeat(MAX_GENUI_PAGE_BYTES - Buffer.byteLength(original.html)) }
    expect(genuiPresentation(page, theme, true)).toEqual({ page, dark: true })
  })
})

describe('GenUI window capabilities', () => {
  it('preserves validated edited version through theme insertion', () => {
    const page = { ...original, boardVersion: 2 }
    expect(genuiPresentation(page, theme, true).page.boardVersion).toBe(2)
  })
  it.each([1, 2, 19, Number.MAX_SAFE_INTEGER])('gates both preload and handler for version %s', version => {
    const page = { ...original, boardVersion: version }
    for (const inline of [false, true]) for (const available of [false, true]) {
      const result = genuiWindowPolicy(page, inline, available)
      expect(result.actions).toBe(version === 1 && !inline && available)
      if (version > 1) expect(result.title).toBe('GenUI board — view and try only')
    }
  })
  it('localizes window titles without changing version-specific action permissions', () => {
    setLanguage('de')
    try {
      expect(genuiWindowPolicy(original, false, true)).toEqual({ actions: true, title: 'GenUI-Board — nur Entwürfe' })
      expect(genuiWindowPolicy(original, true, true)).toEqual({ actions: false, title: 'GenUI-Board — nur Anzeige' })
      expect(genuiWindowPolicy({ ...original, boardVersion: 2 }, false, true)).toEqual({ actions: false, title: 'GenUI-Board — nur ansehen und ausprobieren' })
    } finally { setLanguage('en') }
  })
  it('fails closed for missing or invalid version metadata', () => {
    for (const boardVersion of [undefined, 0, NaN, '1']) {
      expect(genuiWindowPolicy({ ...original, boardVersion } as typeof original, false, true).actions).toBe(false)
    }
  })
})
