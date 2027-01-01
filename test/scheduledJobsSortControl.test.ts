// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { sortCronJobs, type CronJob, type CronSort } from '../src/renderer/src/state/cron'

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
    expect(html).toContain('aria-label="Sort direction: ascending"')
    expect(html).toContain('↑')
    const descHtml = renderToStaticMarkup(
      createElement(module.ScheduledJobsSortControl, {
        sort: { key: 'nextRun', direction: 'desc' },
        onChange: () => {}
      })
    )
    expect(descHtml).toContain('aria-label="Sort direction: descending"')
    expect(descHtml).toContain('↓')
  })

  it('re-sorts the visible jobs when the selector and direction change', async () => {
    setLanguage('en')
    const { ScheduledJobsSortControl } = await import(path)
    const jobs: CronJob[] = [
      { id: 'b', name: 'Beta', enabled: true, nextRunAt: '2026-11-18T15:00:00Z' },
      { id: 'a', name: 'Alpha', enabled: true, nextRunAt: '2026-11-18T10:00:00Z' },
      { id: 'c', name: 'Gamma', enabled: true, nextRunAt: '2026-11-18T12:00:00Z' }
    ]
    function Harness() {
      const [sort, setSort] = useState<CronSort>({ key: 'name', direction: 'asc' })
      const shown = sortCronJobs(jobs, sort.key, sort.direction)
      return createElement(
        'div',
        null,
        createElement(ScheduledJobsSortControl, { sort, onChange: setSort }),
        createElement('ol', null, shown.map(job => createElement('li', { key: job.id }, job.name)))
      )
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(Harness)))
    const names = () => [...host.querySelectorAll('li')].map(item => item.textContent)
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma'])
    const direction = host.querySelector<HTMLButtonElement>('.scheduled-jobs-sort-direction')!
    act(() => direction.click())
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha'])
    const nextRun = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(button => button.textContent === 'Next run')!
    act(() => nextRun.click())
    expect(names()).toEqual(['Beta', 'Gamma', 'Alpha'])
    act(() => direction.click())
    expect(names()).toEqual(['Alpha', 'Gamma', 'Beta'])
    act(() => root.unmount())
    host.remove()
  })
})
