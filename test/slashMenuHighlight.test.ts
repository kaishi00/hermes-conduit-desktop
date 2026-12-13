import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Comments stripped, so a commented-out rule doesn't count (as in composerFold's pins).
const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const composer = readFileSync(new URL('../src/renderer/src/components/Composer.tsx', import.meta.url), 'utf8')
const rule = (selector: string) =>
  css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.()]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

describe("the `/` suggestions' selected row (desktop 1744)", () => {
  it('is drawn in the accent, with a bar of it, not a bare hover band', () => {
    const active = rule('.slash-suggestions button.active')
    // The phone's own tint for the row its arrows are on (ComposerBar's SlashSuggestionsOverlay).
    expect(active).toMatch(/background:\s*var\(--accent-soft\)/)
    // The marker the report asked for: the accent down the row's left edge.
    expect(active).toMatch(/box-shadow:\s*inset 3px 0 0 var\(--accent\)/)
    // The shape the report saw: an 8% white band that read like the rows around it.
    expect(active).not.toMatch(/surface-hover/)
  })

  it('lifts the selected row’s description, and keeps its command in the text color', () => {
    expect(rule('.slash-suggestions button.active .slash-description')).toMatch(/color:\s*var\(--text-2\)/)
    expect(rule('.slash-description')).toMatch(/color:\s*var\(--text-3\)/)
    // The name stays as readable as every other row's: the light theme's accent as text is too dim for 13px.
    expect(rule('.slash-name')).toMatch(/color:\s*var\(--text\)/)
    expect(css).not.toMatch(/\.slash-suggestions button\.active \.slash-name/)
  })

  it('is the row the arrow keys moved to, in both lists the composer draws', () => {
    // Only the picked suggestion is marked active and selected, in the command list and the mention list alike.
    expect(composer).toMatch(/aria-selected=\{command === picked\}/)
    expect(composer).toMatch(/className=\{command === picked \? 'active' : undefined\}/)
    expect(composer).toMatch(/aria-selected=\{choice === pickedTag\}/)
    expect(composer).toMatch(/className=\{choice === pickedTag \? 'active' : undefined\}/)
    // And both menus carry the class the rules above dress.
    expect(composer.match(/className="slash-suggestions/g) ?? []).toHaveLength(2)
  })
})
