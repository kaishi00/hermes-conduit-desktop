import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function blockFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))
  return match?.[1] ?? ''
}

describe('approval description line breaks', () => {
  it('preserves explicit line breaks on .ask-text approval descriptions', () => {
    const body = blockFor('.ask-text')
    expect(body).toMatch(/white-space\s*:\s*(pre-wrap|pre-line)\b/)
  })

  it('preserves explicit line breaks on .work-approval descriptions', () => {
    const body = blockFor('.work-approval > div:not(.pset-actions)')
    expect(body).toMatch(/white-space\s*:\s*(pre-wrap|pre-line)\b/)
  })
})
