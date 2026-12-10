import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8')
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  expect(at).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('\n}', at))
}

describe("a table card wider than its card (hermes-conduit issue 4315)", () => {
  it('fades the edge with columns past it, following the scroll', () => {
    const table = rule('.shown-table')
    expect(table).toContain('overflow-x: auto')
    expect(table).toContain('mask-image')
    expect(table).toContain('animation-timeline: scroll(self inline)')
  })

  it('fades nothing on a table that fits: both fades start at nothing, and only the scroll gives them room', () => {
    for (const name of ['--shown-table-lead', '--shown-table-trail']) expect(rule(`@property ${name}`)).toContain('initial-value: 0px')
    const keyframes = rule('@keyframes shown-table-edges')
    // At the start only the trailing edge fades; at the end only the leading one.
    expect(keyframes).toMatch(/0% \{\s*--shown-table-lead: 0px;\s*--shown-table-trail: 24px;/)
    expect(keyframes).toMatch(/100% \{\s*--shown-table-lead: 24px;\s*--shown-table-trail: 0px;/)
  })
})
