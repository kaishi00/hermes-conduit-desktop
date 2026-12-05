import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Comments stripped, so a commented-out rule doesn't count.
const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const bodies = (selector: string) => [...css.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map(m => m[1])

describe('a task panel’s header buttons', () => {
  it('take a 28 px target, not the 22 px default, with a 16 px icon', () => {
    expect(bodies('.task-panel-head .staged-remove').join('\n')).toMatch(/width:\s*28px/)
    expect(bodies('.task-panel-head .staged-remove').join('\n')).toMatch(/height:\s*28px/)
    expect(bodies('.task-panel-head .staged-remove svg').join('\n')).toMatch(/width:\s*16px/)
  })

  it('keep the head at its 46 px height: the 28 px buttons with 9 px above and below, as 22 px ones had with 12 px', () => {
    expect(bodies('.task-panel-head').join('\n')).toMatch(/padding:\s*9px 16px/)
  })
})
