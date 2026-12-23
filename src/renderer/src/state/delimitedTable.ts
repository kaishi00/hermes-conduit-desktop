// Only render complete rectangular files. A partial table can hide records or
// put values under the wrong heading. On any doubt keep the original text view.
export function delimitedRows(path: string, text: string): string[][] | null {
  const extension = /\.(csv|tsv)$/i.exec(path)?.[1].toLowerCase()
  if (!extension || !text || text.length > 512 * 1024 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\uD800-\uDFFF]/u.test(text)) return null
  const separator = extension === 'csv' ? ',' : '\t'
  const rows: string[][] = []
  let row: string[] = []
  let cells = 0
  let i = text.startsWith('\uFEFF') ? 1 : 0
  while (i <= text.length) {
    if (row.length >= 64 || rows.length >= 5000 || ++cells > 50_000) return null
    let value: string
    if (text[i] === '"') {
      const start = ++i
      while (true) {
        i = text.indexOf('"', i)
        if (i < 0) return null
        if (text[i + 1] !== '"') break
        i += 2
      }
      value = text.slice(start, i++).replaceAll('""', '"')
    } else {
      const start = i
      while (i < text.length && text[i] !== separator && text[i] !== '\r' && text[i] !== '\n') {
        if (text[i] === '"') return null
        i++
      }
      value = text.slice(start, i)
    }
    if (value.length > 16_384) return null
    row.push(value)
    if (text[i] === separator) {
      i++
      continue
    }
    if (row.length < 2 || (rows.length && row.length !== rows[0].length)) return null
    rows.push(row)
    row = []
    if (i === text.length) break
    if (text[i] === '\r') {
      i++
      if (text[i] === '\n') i++
    } else if (text[i] === '\n') i++
    else return null
    if (i === text.length) break
  }
  return rows
}

export type TableSort = { column: number; descending: boolean } | null

// Keep source record numbers through filtering and stable sorting, including
// when a quoted field spans several source lines. Never rewrite cell contents.
export function tableRecords(rows: string[][], header: boolean, query: string, sort: TableSort): number[] {
  const needle = query.toLowerCase()
  const records: number[] = []
  for (let i = header ? 1 : 0; i < rows.length; i++) {
    if (!needle || rows[i].some(value => value.toLowerCase().includes(needle))) records.push(i)
  }
  if (sort) {
    const { column, descending } = sort
    // Pick one ordering for the entire column, even as the filter changes.
    // Only compare as numbers for simple decimals within reliable precision.
    const decimal = rows.every((row, index) => (header && index === 0) ||
      (row[column]?.length <= 15 && /^[+-]?\d+(?:\.\d+)?$/.test(row[column])))
    const compare = decimal
      ? (a: string, b: string) => Number(a) - Number(b)
      : new Intl.Collator(undefined, { numeric: true }).compare
    records.sort((a, b) => compare(rows[a][column], rows[b][column]) * (descending ? -1 : 1))
  }
  return records
}
