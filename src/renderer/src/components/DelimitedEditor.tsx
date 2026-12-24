import { useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { changeField, editableTable, parseGrid } from '../state/delimitedEditing'
import './delimitedEditor.css'

type Props = {
  path: string
  source: string
  bytes?: number
  version?: number
  draft: string
  saving?: boolean
  onChange: (draft: string) => void
  children: ReactNode
}

type Selection = { row: number; column: number }
type Snapshot = Selection & { text: string }
const pageSize = 20

/** The parent owns the only draft and the only Save button. */
export function DelimitedEditor(props: Props) {
  const { path, bytes, version, source } = props
  const eligible = useMemo(() => editableTable(path, source, bytes, version), [path, source, bytes, version])
  if (!eligible) return props.children
  return <Editor key={JSON.stringify([path, version])} {...props} />
}

function Editor({ path, draft, onChange, children, saving }: Props) {
  const [table, setTable] = useState(false)
  const [query, setQuery] = useState('')
  const [heading, setHeading] = useState(true)
  const [sort, setSort] = useState<{ column: number; reverse: boolean }>()
  const [page, setPage] = useState(0)
  const [selected, select] = useState<Selection>()
  const [undo, setUndo] = useState<Snapshot[]>([])
  const [error, setError] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  // One undo step per cell selection. The bounded snapshots also restore the
  // original quoting of a cell whose replacement needed a different encoding.
  const group = useRef<Selection | null>(null)
  const [expected, expectDraft] = useState(draft)
  // A fresh read or a source edit invalidates the old coordinates and history.
  if (draft !== expected) {
    expectDraft(draft)
    setTable(false)
    select(undefined)
    setSort(undefined)
    setUndo([])
    setQuery('')
    setPage(0)
    setError(false)
  }
  const grid = useMemo(() => parseGrid(path, draft), [path, draft])
  const header = heading && !!grid && grid.rows.length > 1
  const records = useMemo(() => {
    if (!table || !grid) return []
    const needle = query.toLowerCase()
    const ids = grid.rows.map((_, i) => i).filter(i => (!header || i > 0) &&
      (!needle || grid.rows[i].some(cell => cell.value.toLowerCase().includes(needle))))
    if (sort && grid.rows[0][sort.column]) {
      const collator = new Intl.Collator(undefined, { numeric: true })
      const at = (id: number) => grid.rows[id][sort.column].value
      ids.sort((a, b) => collator.compare(at(a), at(b)) * (sort.reverse ? -1 : 1))
    }
    return ids
  }, [table, grid, query, sort, header])
  if (!grid) return children
  const pages = Math.max(1, Math.ceil(records.length / pageSize))
  const shown = Math.min(page, pages - 1)
  const field = selected && grid.rows[selected.row]?.[selected.column]
  const label = (row: number, column: number) => '#' + (row + 1) + ' · ' + t('Column') + ' ' + (column + 1)
  function apply(text: string) {
    expectDraft(text)
    onChange(text)
    setError(false)
  }
  const back = () => {
    const last = undo.at(-1)
    if (!last || saving) return
    group.current = null
    setUndo(undo.slice(0, -1))
    select({ row: last.row, column: last.column })
    apply(last.text)
  }
  const toggleSort = (column: number) => {
    setSort(sort?.column !== column ? { column, reverse: false } : sort.reverse ? undefined : { column, reverse: true })
    setPage(0)
  }
  return <>
    <div className="cell-tools">
      <button type="button" className="secondary" onClick={() => setTable(!table)}>{table ? t('Source') : t('Table')}</button>
      {table && <>
        <input type="search" aria-label={t('Filter')} placeholder={t('Filter')} value={query}
          onChange={event => { setQuery(event.target.value); setPage(0) }} />
        {grid.rows.length > 1 && <label><input type="checkbox" checked={header} onChange={() => {
          setHeading(!heading)
          select(undefined)
          setPage(0)
        }} /> #1 · {t('Heading')}</label>}
        <button type="button" className="secondary" disabled={saving || !undo.length} onClick={back}>{t('Undo')}</button>
      </>}
    </div>
    {!table ? children : <>
      {selected && field && <label className="cell-field">
        <span>{label(selected.row, selected.column)}</span>
        <textarea key={selected.row + ':' + selected.column} ref={input} rows={2} autoFocus spellCheck={false}
          disabled={saving} value={field.value.replace(/\r\n?/g, '\n')} onChange={event => {
            const next = changeField(draft, grid, selected.row, selected.column, event.target.value)
            if (next === null) { setError(true); return }
            if (next === draft) return
            if (group.current !== selected) {
              setUndo([...undo.slice(-11), { ...selected, text: draft }])
              group.current = selected
            }
            apply(next)
          }} />
        {error && <span role="alert">{t('This value cannot be stored in this table. The draft is unchanged.')}</span>}
      </label>}
      <div className="cell-grid" role="region" aria-label={t('Table')} tabIndex={0}>
        <table>
          <thead><tr><th scope="col">#</th>{grid.rows[0].map(({ value }, column) =>
            <th key={column} scope="col" aria-sort={sort?.column === column ? sort.reverse ? 'descending' : 'ascending' : 'none'}>
              <button type="button" className="link" onClick={() => toggleSort(column)}>
                {header && value ? value : t('Column') + ' ' + (column + 1)} {sort?.column === column ? t('Text') + (sort.reverse ? ' ↓' : ' ↑') : '↕'}
              </button>
            </th>)}</tr></thead>
          <tbody>{records.slice(shown * pageSize, (shown + 1) * pageSize).map(row => <tr key={row}>
            <th scope="row">{row + 1}</th>
            {grid.rows[row].map(({ value }, column) => <td key={column}>
              <button type="button" className="link" aria-pressed={selected?.row === row && selected.column === column}
                aria-label={label(row, column) + ' · ' + value} title={value} onClick={() => {
                  select({ row, column })
                  setError(false)
                  input.current?.focus()
                }}>{value}</button>
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="cell-tools">
        <button type="button" className="secondary" aria-label={t('Back')} disabled={!shown} onClick={() => setPage(shown - 1)}>←</button>
        <span role="status">{shown + 1} / {pages} · {records.length}</span>
        <button type="button" className="secondary" aria-label={t('Forward')} disabled={shown + 1 >= pages} onClick={() => setPage(shown + 1)}>→</button>
      </div>
    </>}
  </>
}
