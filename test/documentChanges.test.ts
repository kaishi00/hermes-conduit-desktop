import { describe, expect, it } from 'vitest'
import { documentChanges } from '../src/renderer/src/state/documentChanges'

describe('Markdown review against the editor snapshot', () => {
  it('preserves repeated context, insertions, deletions and line numbers', () => {
    expect(documentChanges('one\nsame\nold\nsame\nend', 'one\nsame\nnew\nsame\nend')).toEqual([
      { earlier: 'old\n', current: 'new\n', earlierLine: 3, currentLine: 3, start: 9, end: 13 }
    ])
    expect(documentChanges('a\nb\nc\n', 'b\nc\nd\n')).toEqual([
      { earlier: 'a\n', current: '', earlierLine: 1, currentLine: 1, start: 0, end: 0 },
      { earlier: '', current: 'd\n', earlierLine: 4, currentLine: 3, start: 4, end: 6 }
    ])
  })

  it('keeps whitespace and final line endings exact with textarea offsets', () => {
    expect(documentChanges('', '')).toEqual([])
    expect(documentChanges('', ' ')).toMatchObject([{ earlier: '', current: ' ', start: 0, end: 1 }])
    expect(documentChanges('a\n', 'a')).toMatchObject([{ earlier: 'a\n', current: 'a' }])
    expect(documentChanges('x\r\ny', 'x\ny')).toMatchObject([{ earlier: 'x\r\n', current: 'x\n' }])
    expect(documentChanges('🍋\r\n\r\n  a', '🍋\r\n\r\n\ta')).toMatchObject([{ currentLine: 3, start: 4, end: 6 }])
    expect(documentChanges('abc\nx', 'abc\n')).toMatchObject([{ current: '', start: 4, end: 4 }])
  })

  it('can reconstruct both texts across short, repeated and reordered lines', () => {
    const choices = ['', 'a\n', 'b\n', '\n', 'a\nb\na\n', 'b\na\nb\n', 'a\n\nb\n', 'b', 'b\nb', 'a\na\nb\na']
    for (const before of choices) for (const after of choices) {
      let original = after
      for (const part of documentChanges(before, after).reverse()) {
        expect(after.slice(part.start, part.end)).toBe(part.current)
        original = original.slice(0, part.start) + part.earlier + original.slice(part.end)
      }
      expect(original).toBe(before)
    }
  })

  it('bounds comparison work and keeps both sides of a large rewrite complete', () => {
    for (const n of [101, 600]) {
      const before = 'old\nanchor\n'.repeat(n)
      const after = 'new\nanchor\n'.repeat(n)
      expect(documentChanges(before, after)).toMatchObject([
        { earlier: before.slice(0, -7), current: after.slice(0, -7) }
      ])
    }
    const text = 'x'.repeat(500_000)
    expect(documentChanges(text, 'y')).toMatchObject([{ earlier: text, current: 'y' }])
  })
})
