import { describe, expect, it } from 'vitest'
import { delimitedRows, tableRecords } from '../src/renderer/src/state/delimitedTable'

describe('a complete CSV or TSV read', () => {
  it('keeps quoted delimiters and newlines, escaped quotes, blanks and the last empty field', () => {
    expect(delimitedRows('/r/file.CSV', '\uFEFF,,Title\r\n"one, two","x\r\ny","""ok"""\r  ,🌱,\n')).toEqual([
      ['', '', 'Title'], ['one, two', 'x\r\ny', '"ok"'], ['  ', '🌱', '']
    ])
    expect(delimitedRows('C:\\a.tsv', '"a\tb"\tx,y\n1\t')).toEqual([['a\tb', 'x,y'], ['1', '']])
    expect(delimitedRows('x.csv', ',')).toEqual([['', '']])
  })

  it('never guesses from the body or silently repairs a damaged record', () => {
    expect(delimitedRows('csv.txt', 'a,b')).toBeNull()
    for (const text of ['', 'a;b', 'a\tb', 'a,b\nx', 'a,b\nx,y,z', 'a,b\n\nx,y', '"a","x', '"a"b,c', 'a,b"', 'a,\0', 'a,\ufffd', 'a,\ud800']) {
      expect(delimitedRows('x.csv', text)).toBeNull()
    }
  })

  it('falls back as a whole at the record, column, cell, field and input bounds', () => {
    expect(delimitedRows('x.csv', 'a,b\n'.repeat(5000))).toHaveLength(5000)
    for (const text of ['a,b\n'.repeat(5001), ','.repeat(64), (','.repeat(10) + '\n').repeat(5000),
      'a,' + 'x'.repeat(16_385), ('a,' + 'x'.repeat(8192) + '\n').repeat(64)]) {
      expect(delimitedRows('x.csv', text)).toBeNull()
    }
  })

  it('orders simple signed decimals without changing their spelling or stripping mixed text', () => {
    const rows = delimitedRows('x.csv', 'n,label\n-2,Bay 20\n-10,Bay 3\n1.2,Bay 1\n1.10,Bay 2')!
    expect(tableRecords(rows, true, '', { column: 0, descending: false })).toEqual([2, 1, 4, 3])
    expect(tableRecords(rows, true, '', { column: 1, descending: false })).toEqual([3, 4, 2, 1])
    expect(rows[4]).toEqual(['1.10', 'Bay 2'])
  })

  it('filters literal substrings and sorts naturally with stable ties and original record identity', () => {
    const rows = delimitedRows('x.csv', 'a,a\n10,A.*\n2,b\n10,a.*\n1,c')!
    expect(tableRecords(rows, true, 'A.*', null)).toEqual([1, 3])
    expect(tableRecords(rows, true, '', { column: 0, descending: false })).toEqual([4, 2, 1, 3])
    expect(tableRecords(rows, true, '', { column: 0, descending: true })).toEqual([1, 3, 2, 4])
    expect(tableRecords(rows, false, '', null)).toEqual([0, 1, 2, 3, 4])
  })
})
