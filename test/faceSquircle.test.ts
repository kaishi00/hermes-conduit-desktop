import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]>]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''

describe('bot faces are squircles, as the app mark in the rail corner', () => {
  it('shares the rail mark\'s corner ratio (8px on 28px, at 32px)', () => {
    expect(rule(':root').length).toBeGreaterThan(0)
    expect(css).toMatch(/--face-radius: 28\.57%;/)
    expect(rule('.rail-brand .brand-mark')).toMatch(/width: 32px[\s\S]*border-radius: var\(--face-radius\)/)
  })

  it.each(['.bot-avatar', '.profile-column-face', '.profile-column-all', '.work-ring', '.bot-face', '.draft-face'])('%s uses it, never a circle', selector => {
    const body = rule(selector)
    // A ring round the face is concentric with it: the face's corner plus the gap between them.
    expect(body).toMatch(/border-radius: (var\(--face-radius\)|calc\(var\(--face-radius\) \+ [\d.]+px\))/)
    expect(body).not.toMatch(/border-radius: 50%/)
  })

  it('people stay round: a person\'s picture is a circle, only bots are squircles', () => {
    expect(rule('.bot-avatar.person')).toMatch(/border-radius: 50%/)
    for (const selector of ['.room-person-face', '.rail-brand .brand-you', '.rail-brand .brand-you img']) {
      expect(rule(selector)).toMatch(/border-radius: 50%/)
      expect(rule(selector)).not.toContain('--face-radius')
    }
    expect(css.indexOf('\n.bot-avatar.person {')).toBeGreaterThan(css.indexOf('\n.bot-avatar {'))
  })

  it('draws the glow ring inside the face, where no clipping parent can cut it', () => {
    expect(rule('.bot-avatar::after')).toMatch(/inset: 0[\s\S]*box-shadow: inset 0 0 0 2px var\(--face-ring/)
  })
})
