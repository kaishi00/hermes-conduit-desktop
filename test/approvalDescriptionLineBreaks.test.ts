import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const source = (file: string) => readFileSync(join(__dirname, '../src/renderer/src/components', file), 'utf8')

function blockFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))
  return match?.[1] ?? ''
}

// Issue 1675: a plugin's approval reason is a heading and one line per item, up to
// a hundred lines. The card keeps its line breaks and indents, and scrolls past a
// few lines so Approve and Deny stay on it.
describe('approval description line breaks', () => {
  it('keeps the line breaks of an ask card’s text, and breaks a long word rather than let it out', () => {
    expect(blockFor('.ask-text')).toMatch(/white-space\s*:\s*pre-wrap\b/)
    expect(blockFor('.ask-text')).toMatch(/overflow-wrap\s*:\s*anywhere\b/)
  })

  it('scrolls a long approval reason on the chat’s and the room’s card', () => {
    expect(blockFor('.ask-reason')).toMatch(/max-height\s*:/)
    expect(blockFor('.ask-reason')).toMatch(/overflow\s*:\s*auto\b/)
    expect(source('RequestCard.tsx')).toContain('className="ask-text ask-reason"')
    expect(source('RoomView.tsx')).toContain('className="ask-text ask-reason"')
  })

  it('keeps the line breaks of a workstream approval on the Work panel, and scrolls a long one', () => {
    const body = blockFor('.work-approval-text')
    expect(body).toMatch(/white-space\s*:\s*pre-wrap\b/)
    expect(body).toMatch(/overflow-wrap\s*:\s*anywhere\b/)
    expect(body).toMatch(/max-height\s*:/)
    expect(body).toMatch(/overflow\s*:\s*auto\b/)
    expect(source('WorkPanel.tsx')).toContain('className="work-approval-text"')
  })

  // Issue 1746: the boxes that scroll are tab stops only while they overflow (state/scrollReach.ts).
  it('hands each scrolling box to the keyboard reach hook, spread on the box', () => {
    for (const file of ['RequestCard.tsx', 'RoomView.tsx', 'WorkPanel.tsx']) expect(source(file)).toContain('useScrollReach')
    // The spread is what puts the tab stop on the box: the ref alone carries nothing.
    // Named once and back-referenced, so a box crossed onto another hook's reach
    // (`ref={command.ref} {...reason.reach}`) reads as the bug it is.
    const spread = (start: string) => new RegExp(`className="${start}" ref=\\{(\\w+)\\.ref\\} \\{\\.\\.\\.\\1\\.reach\\}`)
    expect(source('RequestCard.tsx')).toMatch(spread('ask-text ask-reason'))
    expect(source('RequestCard.tsx')).toMatch(spread('ask-command'))
    expect(source('RoomView.tsx')).toMatch(spread('ask-text ask-reason'))
    expect(source('RoomView.tsx')).toMatch(spread('ask-command'))
    expect(source('WorkPanel.tsx')).toMatch(spread('work-approval-text'))
  })
})
