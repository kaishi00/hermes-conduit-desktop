import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'

const path = '../src/renderer/src/components/ScheduledJobsSortControl'

describe('scheduled job sorting controls', () => {
  it('draws a sort selector and a direction button', async () => {
    setLanguage('en')
    const module = await import(path).catch(() => null)
    expect(module?.ScheduledJobsSortControl).toBeTypeOf('function')
    const html = renderToStaticMarkup(
      createElement(module.ScheduledJobsSortControl, {
        sort: { key: 'nextRun', direction: 'asc' },
        onChange: () => {}
      })
    )
    expect(html).toContain('role="radiogroup"')
    expect(html.match(/role="radio"/g)).toHaveLength(3)
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('aria-label="Sort"')
    expect(html).toContain('aria-label="Sort direction"')
    expect(html).toContain('↑')
  })
})
