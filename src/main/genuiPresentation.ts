import { t } from '../shared/i18n'
import { pageColor, type PageTheme } from '../shared/pageTheme'
import { MAX_GENUI_PAGE_BYTES, type GenuiPageResponse } from './genuiPageResponse'

const COLORS = [
  ['foreground', '--foreground', ''],
  ['mutedForeground', '--muted-foreground', '--ui-text-tertiary'],
  ['accent', '--accent', '--ui-accent'],
  ['border', '--border', '--ui-stroke-tertiary'],
  ['card', '--card', '--ui-bg-card'],
  ['background', '--background', '']
] as const satisfies readonly (readonly [keyof PageTheme, string, string])[]

/** Only a small color allowlist is accepted from the trusted UI. No markup,
 * URLs, arbitrary declarations, executable code, or CSP changes. The verified
 * producer envelope must already have been checked by the response reader. */
export function genuiPresentation(page: GenuiPageResponse, input: unknown, fallbackDark: boolean): { page: GenuiPageResponse; dark: boolean } {
  const theme = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null
  const dark = typeof theme?.light === 'boolean' ? !theme.light : fallbackDark
  const declarations = [`color-scheme:${dark ? 'dark' : 'light'}`]
  for (const [key, variable, alias] of COLORS) {
    const value = theme?.[key]
    if (typeof value !== 'string' || value.length > 96 || /[\p{Cc}\p{Cf}]/u.test(value)) continue
    const color = pageColor(value)
    if (!color) continue
    declarations.push(`${variable}:${color}`)
    if (alias) declarations.push(`${alias}:var(${variable})`)
  }
  // The producer permits inline styles. Add only fixed CSS with validated
  // color values after its CSP meta, never rewrite executable bytes or data.
  const at = page.html.indexOf('</head>\n<body>')
  if (at < 0) return { page, dark: fallbackDark }
  const style = `<style id="conduit-genui-theme">html:root{${declarations.join(';')}}</style>\n`
  const html = page.html.slice(0, at) + style + page.html.slice(at)
  if (Buffer.byteLength(html, 'utf8') > MAX_GENUI_PAGE_BYTES) return { page, dark: fallbackDark }
  return { page: { ...page, html }, dark }
}

/** A validated page version is necessary but not sufficient for draft access.
 * The actual window still checks ownership, activation and confirmation. */
export function genuiWindowPolicy(page: GenuiPageResponse, inline: boolean, draftAvailable: boolean): { actions: boolean; title: string } {
  const actions = page.boardVersion === 1 && !inline && draftAvailable
  const title = page.boardVersion > 1 ? t('GenUI board — view and try only') :
    actions ? t('GenUI board — drafts only') : t('GenUI board — drawing only')
  return { actions, title }
}
