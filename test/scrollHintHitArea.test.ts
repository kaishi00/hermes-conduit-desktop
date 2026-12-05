import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The chip over a faces strip covers part of the first and last face: only its chevron may take a click there, or the
// click scrolls a page instead of opening that bot (issue 1300).

const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8')

/** The declarations of the first rule with this exact selector. */
function rule(selector: string): string {
  const at = css.indexOf(selector)
  expect(at).toBeGreaterThan(-1)
  const end = css.indexOf('}', at)
  expect(end).toBeGreaterThan(at)
  return css.slice(at + selector.length, end)
}

describe('a scroll hint’s chip over the faces (issue 1300)', () => {
  it('lets a click through its box to the face, with only the chevron interactive', () => {
    expect(rule('.scroll-hint {')).toContain('pointer-events: none')
    expect(rule('.scroll-hint .icon,\n.scroll-hint svg {')).toContain('pointer-events: auto')
  })
})
