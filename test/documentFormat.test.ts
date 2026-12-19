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

it('unmarks just the selected part of an already marked phrase instead of nesting marks (desktop#2096)', () => {
  const bold = '**hello world**'
  const world = formatDocument(bold, 8, 13, 'bold')
  expect(world.text).toBe('**hello** world')
  expect(world.text.slice(world.start, world.end)).toBe('world')
  const hell = formatDocument('**hello**', 2, 6, 'bold')
  expect(hell.text).toBe('hell**o**')
  expect(hell.text.slice(hell.start, hell.end)).toBe('hell')
  const word = formatDocument('*hello world*', 7, 12, 'italic')
  expect(word.text).toBe('*hello* world')
  expect(word.text.slice(word.start, word.end)).toBe('world')
})

it('moves spaces out of the marks when the unmarked part ends beside one', () => {
  const hello = formatDocument('**hello world**', 2, 8, 'bold')
  expect(hello.text).toBe('hello **world**')
  expect(hello.text.slice(hello.start, hello.end)).toBe('hello ')
})

it('leaves a selection alone when its marks are not a single clean pair', () => {
  const nested = '**hello *world***'
  const edit = formatDocument(nested, 9, 14, 'bold')
  expect(edit.text).toBe(nested)
  expect({ start: edit.start, end: edit.end }).toEqual({ start: 9, end: 14 })
  const triple = '***hello***'
  expect(formatDocument(triple, 3, 7, 'bold').text).toBe(triple)
})

it('still nests a different mark inside an existing one', () => {
  const italic = formatDocument('**hello world**', 8, 13, 'italic')
  expect(italic.text).toBe('**hello *world***')
  expect(italic.text.slice(italic.start, italic.end)).toBe('world')
  expect(formatDocument('*word*', 1, 5, 'bold').text).toBe('***word***')
})

it('wraps plain text between two marked phrases instead of merging them (desktop#2096 review)', () => {
  const spaced = '**a** x mid y **z**'
  const wrapped = formatDocument(spaced, 6, 13, 'bold')
  expect(wrapped.text).toBe('**a** **x mid y** **z**')
  expect(wrapped.text.slice(wrapped.start, wrapped.end)).toBe('x mid y')
  const touching = '**a**x**z**'
  expect(formatDocument(touching, 5, 6, 'bold').text).toBe('**a****x****z**')
  const after = formatDocument('**a**b', 5, 6, 'bold')
  expect(after.text).toBe('**a****b**')
  const before = formatDocument('a**b**', 0, 1, 'bold')
  expect(before.text).toBe('**a****b**')
  const punctuated = '**a!** mid **z**'
  expect(formatDocument(punctuated, 7, 10, 'bold').text).toBe('**a!** **mid** **z**')
  const intrawordItalic = formatDocument('a*b*c', 2, 3, 'italic')
  expect(intrawordItalic.text).toBe('abc')
  const intrawordBold = formatDocument('a**b**c', 3, 4, 'bold')
  expect(intrawordBold.text).toBe('abc')
  expect(formatDocument('x**word** more', 3, 7, 'bold').text).toBe('xword more')
})

it('toggles and unmarks emphasis that spans a soft line break (desktop#2096 review)', () => {
  const across = '**a\nb**'
  expect(formatDocument(across, 2, 5, 'bold').text).toBe('a\nb')
  const part = '**a\nbc**'
  expect(formatDocument(part, 2, 6, 'bold').text).toBe('a\nbc')
  expect(formatDocument(part, 4, 6, 'bold').text).toBe('**a**\nbc')
  expect(formatDocument(part, 2, 3, 'bold').text).toBe('a\n**bc**')
})

it('leaves a selection alone when its star runs close one span and open the next (desktop#2096 review)', () => {
  const mixed = '*a**b**c*'
  expect(formatDocument(mixed, 4, 5, 'italic').text).toBe(mixed)
  expect(formatDocument(mixed, 4, 5, 'bold').text).toBe(mixed)
})
