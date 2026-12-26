import { useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { isEnvironmentFile } from '../state/artifactEditing'
import { delimitedRows, tableRecords, type TableSort } from '../state/delimitedTable'
import './delimitedPreview.css'

const pageSize = 25

type Props = { path: string; text: string; truncated?: boolean; children: ReactNode }

/** A view of the same read as Source. Edits and downloads still use the original file. */
export function DelimitedPreview({ path, text, truncated, children }: Props) {
  const rows = useMemo(() => truncated || isEnvironmentFile(path) ? null : delimitedRows(path, text), [path, text, truncated])
  if (!rows) return children
  return <TableView key={path} rows={rows}>{children}</TableView>
}

function TableView({ rows, children }: { rows: string[][]; children: ReactNode }) {
  const [source, setSource] = useState(false)
  const [header, setHeader] = useState(rows.length > 1)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<TableSort>(null)
  const [page, setPage] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  const [previous, setPrevious] = useState(rows)
  // The same file read again: rows Hermes added keep the filter and the sort, and other columns start over.
  if (previous !== rows) {
    setPrevious(rows)
    if (previous.length < 2 || rows.length < 2) setHeader(rows.length > 1)
    if (previous[0].length !== rows[0].length) {
      setHeader(rows.length > 1)
      setQuery('')
      setSort(null)
      setPage(0)
    }
  }
  const records = useMemo(() => tableRecords(rows, header, query, sort), [rows, header, query, sort])
  const pages = Math.max(1, Math.ceil(records.length / pageSize))
  // A shorter reread can leave the page shown past the end.
  const shown = Math.min(page, pages - 1)
  const go = (index: number) => {
    if (scroll.current) scroll.current.scrollTop = 0
    setPage(index)
  }
  const toggle = (column: number) => {
    if (sort?.column !== column) setSort({ column, descending: false })
    else setSort(sort.descending ? null : { column, descending: true })
    go(0)
  }
  return (
    <>
      <div className="dt-tools">
        <button type="button" className="secondary" onClick={() => setSource(!source)}>{source ? t('Show Formatted') : t('Show Source')}</button>
        {!source && (
          <>
            <input type="search" aria-label={t('Filter')} placeholder={t('Filter')} value={query}
              onChange={e => { setQuery(e.target.value); go(0) }} />
            {rows.length > 1 && (
              <label>
                <input type="checkbox" checked={header} onChange={e => { setHeader(e.target.checked); go(0) }} />
                {t('First row is the header')}
              </label>
            )}
            <span role="status">{records.length} / {rows.length - Number(header)}</span>
          </>
        )}
      </div>
      {source ? children : (
        <>
          <div className="dt-scroll" role="region" tabIndex={0} aria-label={t('Table')} ref={scroll}>
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {rows[0].map((name, column) => {
                    const active = sort?.column === column
                    return (
                      <th key={column} scope="col" aria-sort={active ? sort.descending ? 'descending' : 'ascending' : undefined}>
                        <button type="button" className="link" onClick={() => toggle(column)}>
                          <span>{t('Column')} {column + 1}</span>
                          {header && name && <b dir="auto" title={name}>{name}</b>}
                          <span aria-hidden="true">{active ? sort.descending ? '↓' : '↑' : '↕'}</span>
                        </button>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {records.slice(shown * pageSize, (shown + 1) * pageSize).map(index => (
                  <tr key={index}>
                    <th scope="row">{index + 1}</th>
                    {rows[index].map((value, column) => <td dir="auto" key={column}>{value}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {!records.length && <p className="meta">{t('No matches')}</p>}
          </div>
          {pages > 1 && (
            <div className="dt-tools">
              <button type="button" className="secondary" disabled={!shown} onClick={() => go(shown - 1)}>{t('Previous Page')}</button>
              <span>{t('Page')} {shown + 1} / {pages}</span>
              <button type="button" className="secondary" disabled={shown + 1 >= pages} onClick={() => go(shown + 1)}>{t('Next Page')}</button>
            </div>
          )}
        </>
      )}
    </>
  )
}
