import { canEditPath } from './artifactEditing'

export type Field = { from: number; to: number; value: string }
export type Grid = { rows: Field[][]; separator: string; newline: string }

// The read-text endpoint decodes UTF-8 with replacement. A partial or lossy
// decode cannot establish that the rest of the file will survive a cell edit.
export function editableTable(path: string, source: string, bytes?: number, version?: number) {
  return /\.(csv|tsv)$/i.test(path) && canEditPath(path) && Number.isFinite(version) &&
    source.length <= 256 * 1024 && bytes === new TextEncoder().encode(source).length &&
    parseGrid(path, source) !== null
}

const invalid = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\uD800-\uDFFF]/u

// Retain the exact source span including quotes, excluding the BOM and
// separators. Even mixed line endings outside the replaced span are untouched.
export function parseGrid(path: string, source: string): Grid | null {
  const type = /\.(csv|tsv)$/i.exec(path)?.[1].toLowerCase()
  if (!type || !source || source.length > 256 * 1024 || invalid.test(source)) return null
  const separator = type === 'csv' ? ',' : '\t'
  const rows: Field[][] = []
  let row: Field[] = []
  let start = source.startsWith('\uFEFF') ? 1 : 0
  let quoted = false
  let newline = ''
  let count = 0
  for (let i = start; i <= source.length; i++) {
    const ch = source[i]
    if (ch === '"') {
      if (i === start) quoted = true
      else if (!quoted) return null
      else if (source[i + 1] === '"') i++
      else {
        quoted = false
        const next = source[i + 1]
        if (next && next !== separator && next !== '\n' && next !== '\r') return null
      }
      continue
    }
    if (quoted || (ch && ch !== separator && ch !== '\n' && ch !== '\r')) continue
    if (++count > 20_000 || row.length >= 64 || rows.length >= 2000) return null
    const value = source[start] === '"' ? source.slice(start + 1, i - 1).replaceAll('""', '"') : source.slice(start, i)
    if (value.length > 8192) return null
    row.push({ from: start, to: i, value })
    if (ch !== separator) {
      if (row.length < 2 || (rows.length && rows[0].length !== row.length)) return null
      rows.push(row)
      row = []
      const end = i
      if (ch === '\r' && source[i + 1] === '\n') i++
      newline ||= source.slice(end, i + 1)
      if (i + 1 >= source.length) break
    }
    start = i + 1
  }
  return quoted || !rows.length ? null : { rows, separator, newline: newline || '\n' }
}

export function changeField(source: string, grid: Grid, row: number, column: number, input: string): string | null {
  const field = grid.rows[row]?.[column]
  if (!field || invalid.test(input) || input.length > 8192) return null
  // Textareas expose LF even for CRLF. Retain the original breaks by
  // position, using the file's first record ending for any additional lines.
  const breaks = field.value.match(/\r\n?|\n/g) ?? []
  let index = 0
  const value = input.replace(/\r\n?|\n/g, () => breaks[index++] ?? grid.newline)
  if (value === field.value) return source
  if (value.length > 8192) return null
  const quote = source[field.from] === '"' || value.includes(grid.separator) || /["\r\n]/.test(value) ||
    (field.from === 0 && value.startsWith('\uFEFF'))
  const replacement = quote ? '"' + value.replaceAll('"', '""') + '"' : value
  const next = source.slice(0, field.from) + replacement + source.slice(field.to)
  return next.length <= 256 * 1024 ? next : null
}
