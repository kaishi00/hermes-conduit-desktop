import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

beforeAll(() => {
  const store = new Map<string, string>()
  Object.assign(globalThis, {
    window: Object.assign(globalThis.window ?? {}, { conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) }), addEventListener() {}, removeEventListener() {} }),
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
})

// The renderer's component, checked by tsconfig.web.json.
const transcript = '../src/renderer/src/components/Transcript.tsx'
const load = async () => (await import(/* @vite-ignore */ transcript)) as { CronReportCard: unknown; BriefCard: unknown }

describe('a folded card (issue desktop#785)', () => {
  it('draws a scheduled job report’s preview as markdown, never the raw marks', async () => {
    const { CronReportCard } = await load()
    const report = '### Gmail monitoring incomplete — Nov 30\n\nThe **inbox** check timed out.\n\n- Retry at 10:00'
    const html = renderToStaticMarkup(createElement(CronReportCard as never, { job: 'Gmail attention alerts', report }))
    expect(html).toContain('folded-markdown')
    expect(html).toContain('--folded-lines:6')
    expect(html).toMatch(/<h3>Gmail monitoring incomplete — Nov 30<\/h3>/)
    expect(html).toContain('<strong>inbox</strong>')
    expect(html).toMatch(/<li>Retry at 10:00<\/li>/)
    expect(html).not.toContain('###')
    expect(html).not.toContain('**')
  })

  it('names a delivered file in the preview rather than drawing it', async () => {
    const { CronReportCard } = await load()
    const html = renderToStaticMarkup(createElement(CronReportCard as never, { job: 'Charts', report: '## Daily chart\n@image:/home/hermes/out/chart.png' }))
    expect(html).toContain('<h2>Daily chart</h2>')
    expect(html).toContain('chart.png')
    expect(html).not.toContain('/home/hermes/out/')
    expect(html).not.toContain('<img')
  })

  it('draws a brief’s folded task as markdown too, cut at three lines', async () => {
    const { BriefCard } = await load()
    const html = renderToStaticMarkup(createElement(BriefCard as never, { bot: 'Atlas', task: '## Goal\nShip the **release** notes.' }))
    expect(html).toContain('--folded-lines:3')
    expect(html).toContain('<h2>Goal</h2>')
    expect(html).toContain('<strong>release</strong>')
    expect(html).not.toContain('## ')
  })
})
