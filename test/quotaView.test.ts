import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ProviderQuota } from '../src/renderer/src/state/usage'

const quota = (over: Partial<ProviderQuota>): ProviderQuota => ({ slug: 'p', title: 'P', windows: [], accounts: [], limit: null, details: [], ...over })

async function draw(value: ProviderQuota): Promise<string> {
  // By path, as the other renderer tests draw a component: the node project has no JSX.
  const path = '../src/renderer/src/components/QuotaView.tsx'
  const { Quota } = (await import(/* @vite-ignore */ path)) as { Quota: unknown }
  return renderToStaticMarkup(createElement(Quota as never, { quota: value, language: 'en', now: 0 }))
}

describe('Quota details', () => {
  it('draws a provider card from its details alone', async () => {
    const html = await draw(quota({ slug: 'vercel-ai-gateway', title: 'Vercel AI Gateway', details: ['AI Gateway credits: $4.60'] }))
    expect(html).toContain('Vercel AI Gateway')
    expect(html).toContain('class="meta usage-detail"')
    expect(html).toContain('AI Gateway credits: $4.60')
  })

  it('draws details under the windows, and nothing for a quota with neither', async () => {
    const html = await draw(
      quota({
        windows: [{ label: 'Session', usedPercent: 30, modelScoped: false }],
        details: ['AI Gateway credits: $4.60']
      })
    )
    expect(html).toContain('usage-window')
    expect(html).toContain('AI Gateway credits: $4.60')
    expect(html.indexOf('usage-window')).toBeLessThan(html.indexOf('usage-detail'))
    expect(await draw(quota({}))).toBe('')
  })
})
