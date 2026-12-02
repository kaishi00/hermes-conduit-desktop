import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
const rule = (selector: string) =>
  css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

it('wraps a long unbroken Kanban card summary inside its two-line preview (desktop 810; two lines since desktop 1055)', () => {
  const summary = rule('.card-summary')
  expect(summary).toMatch(/overflow-wrap:\s*anywhere/)
  expect(summary).toMatch(/-webkit-line-clamp:\s*2/)
})

it("centers New Bot and Edit Bot in the page's 880 px column within their own pane (desktop 809)", () => {
  expect(rule('.bot-editor')).toMatch(/padding-inline:\s*48px/)
  const form = rule('.bot-editor > .pset')
  expect(form).toMatch(/max-width:\s*880px/)
  expect(form).toMatch(/margin-inline:\s*auto/)
})

it('truncates a Work card activity on one line so the status chip keeps its room', () => {
  const activity = rule('.work-card-activity')
  expect(activity).toMatch(/min-width:\s*0/)
  expect(activity).toMatch(/text-overflow:\s*ellipsis/)
  expect(activity).toMatch(/white-space:\s*nowrap/)
  expect(css).toMatch(/\.work-card-line > :not\(\.work-card-activity, \.status-chip\)/)
})
