import { describe, expect, it } from 'vitest'
import { changeField, editableTable, parseGrid } from '../src/renderer/src/state/delimitedEditing'

describe('editing UTF-8 delimited text in place', () => {
  const csv = '\uFEFF"one",two,three\r\n"007","first\r\nsecond",\n3,4,"5"\r'
  it('keeps every other byte, existing quotes, field breaks, trailing empties and the BOM', () => {
    const grid = parseGrid('a.CSV', csv)!
    expect(grid.rows.map(row => row.map(cell => cell.value))).toEqual([
      ['one', 'two', 'three'], ['007', 'first\r\nsecond', ''], ['3', '4', '5']
    ])
    expect(changeField(csv, grid, 1, 1, 'first\nsecond')).toBe(csv)
    expect(changeField(csv, grid, 1, 1, 'a\nb\nc')).toBe(csv.replace('first\r\nsecond', 'a\r\nb\r\nc'))
    expect(changeField(csv, grid, 1, 0, '9')).toBe(csv.replace('"007"', '"9"'))
    expect(changeField(csv, grid, 1, 2, 'a,"世界"')).toBe(csv.replace(',\n3', ',"a,""世界"""\n3'))
    expect(changeField(csv, grid, 2, 0, '=A2+1')).toBe(csv.replace('3,4', '=A2+1,4'))
    expect(changeField(csv, grid, 99, 0, 'x')).toBeNull()
    for (const value of ['\0', '\uFFFD', '\uD800', 'a'.repeat(8193)]) expect(changeField(csv, grid, 0, 1, value)).toBeNull()
  })

  it('retains literal TSV values, even when editing the first or last character', () => {
    const text = 'a\tb\r1\t'
    const grid = parseGrid('x.tsv', text)!
    expect(changeField(text, grid, 1, 1, 'x\ty')).toBe(text + '"x\ty"')
    expect(changeField(text, grid, 0, 0, '\uFEFFa')).toBe('"\uFEFFa"\tb\r1\t')
    expect(changeField(text, grid, 0, 0, 'a,b')).toBe('a,b\tb\r1\t')
  })

  it('splices exactly one field in generated, mixed-ending CSV and TSV records', () => {
    const values = ['001', 'a,b', 't\tb', 'a"b', '😀', '', 'line\nnext', '=2+1', '<b>', '  ']
    for (const separator of [',', '\t']) {
      const path = separator === ',' ? 'f.csv' : 'f.tsv'
      const quote = (v: string) => '"' + v.replaceAll('"', '""') + '"'
      const rows = Array.from({ length: 12 }, (_, r) => values.map((_, c) => {
        const value = values[(r + c) % values.length]
        return (c + r) % 2 || /["\n]/.test(value) || value.includes(separator) ? quote(value) : value
      }))
      const print = () => rows.map((row, i) => row.join(separator) + ['\r\n', '\n', '\r'][i % 3]).join('')
      const text = print()
      const grid = parseGrid(path, text)!
      const edit = 'new' + separator + '"'
      rows.forEach((row, r) => row.forEach((original, c) => {
        row[c] = quote(edit)
        expect(changeField(text, grid, r, c, edit)).toBe(print())
        row[c] = original
      }))
    }
  })

  it('requires full, lossless text and a guarded version', () => {
    const bytes = new TextEncoder().encode(csv).length
    expect(editableTable('a.csv', csv, bytes, 1)).toBe(true)
    for (const path of ['a.txt', '.env.csv', '/.hermes/conduit/room-files/123/a.csv']) {
      expect(editableTable(path, csv, bytes, 1)).toBe(false)
    }
    for (const size of [undefined, bytes - 1, bytes + 1]) expect(editableTable('a.csv', csv, size, 1)).toBe(false)
    for (const version of [undefined, NaN, Infinity]) expect(editableTable('a.csv', csv, bytes, version)).toBe(false)
    for (const bad of ['', 'abc', 'a,b\n1', 'x,"unfinished', 'a,"text" ', 'x,b"c', 'x,\0', 'x,\uFFFD',
      'x,\uDC00', 'x,'.repeat(65), 'x,y\n'.repeat(2001), 'a'.repeat(8193) + ',x', 'a,b\n\n']) {
      expect(parseGrid('x.csv', bad)).toBeNull()
    }
  })
})
