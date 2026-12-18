import { describe, expect, it } from 'vitest'
import { formatDocument } from '../src/renderer/src/state/documentFormat'

describe('Markdown document formatting', () => {
  it('formats only a selected passage and toggles its marks back off', () => {
    const original = '# Brief\n\nFirst second.\n\n[Keep](https://example.test)\n'
    const start = original.indexOf('second')
    const bold = formatDocument(original, start, start + 6, 'bold')
    expect(bold.text).toBe(original.replace('second', '**second**'))
    expect(bold.text.slice(bold.start, bold.end)).toBe('second')
    expect(formatDocument(bold.text, bold.start, bold.end, 'bold').text).toBe(original)
  })

  it('adds a table without replacing selected prose', () => {
    const original = 'Important prose\n\nMore prose'
    const table = formatDocument(original, 0, 9, 'table')
    expect(table.text).toContain('Important prose\n\n| Column 1 | Column 2 |')
    expect(table.text).toContain('\n\nMore prose')
    expect(table.text.slice(table.start, table.end)).toBe('Column 1')
  })

  it('creates an escaped link label and selects the placeholder URL rather than the prose', () => {
    const edit = formatDocument('see [a] next', 4, 7, 'link')
    expect(edit.text).toBe('see [\\[a\\]](https://) next')
    expect(edit.text.slice(edit.start, edit.end)).toBe('https://')
  })

  it('limits headings and list markers to the selected lines', () => {
    const heading = formatDocument('one\ntwo\nthree', 5, 5, 'heading')
    expect(heading.text).toBe('one\n## two\nthree')
    const list = formatDocument('one\ntwo\nthree', 1, 6, 'list')
    expect(list.text).toBe('- one\n- two\nthree')
  })
})

it('excludes the following line when a selection ends at its start, including reversed selections', () => {
  const lines = 'one\ntwo\nthree'
  expect(formatDocument(lines, 0, 4, 'list').text).toBe('- one\ntwo\nthree')
  expect(formatDocument(lines, 8, 0, 'heading').text).toBe('## one\n## two\nthree')
  expect(formatDocument(lines, 4, 4, 'heading').text).toBe('one\n## two\nthree')
  expect(formatDocument(lines, 0, 4, 'table').text).toMatch(/\n\ntwo\nthree$/)
})

it('toggles italic independently of bold around the same selection', () => {
  const bold = formatDocument('word', 0, 4, 'bold')
  const both = formatDocument(bold.text, bold.start, bold.end, 'italic')
  expect(both.text).toBe('***word***')
  expect(formatDocument(both.text, both.start, both.end, 'italic')).toEqual(bold)
  expect(formatDocument(both.text, both.start, both.end, 'bold').text).toBe('*word*')
})

it('keeps the one blank line already after the selection when it adds a table (desktop#2090 review)', () => {
  const edit = formatDocument('line1\n\nline2', 0, 5, 'table')
  expect(edit.text).toBe('line1\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n\nline2')
})

it('keeps the one blank line already after the selection in a CRLF file (desktop#2098)', () => {
  const edit = formatDocument('line1\r\n\r\nline2', 0, 5, 'table')
  expect(edit.text).toBe('line1\r\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n\r\nline2')
})
