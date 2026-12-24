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
  // A reread of the same path may have different columns and fewer pages.
  if (previous !== rows) {
    setPrevious(rows)
    setHeader(rows.length > 1)
    setQuery('')
    setSort(null)
    setPage(0)
  }
  const records = useMemo(() => tableRecords(rows, header, query, sort), [rows, header, query, sort])
  const pages = Math.max(1, Math.ceil(records.length / pageSize))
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
        <button type="button" className="secondary" onClick={() => setSource(!source)}>{source ? t('Table') : t('Source')}</button>
        {!source && (
          <>
            <input type="search" aria-label={t('Filter')} placeholder={t('Filter')} value={query}
              onChange={e => { setQuery(e.target.value); go(0) }} />
            {rows.length > 1 && (
              <label>
                <input type="checkbox" checked={header} onChange={e => { setHeader(e.target.checked); go(0) }} />
                #1 · {t('Heading')}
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
                {records.slice(page * pageSize, (page + 1) * pageSize).map(index => (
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
              <button type="button" className="secondary" disabled={!page} onClick={() => go(page - 1)}>{t('Back')}</button>
              <span>{t('Page')} {page + 1} / {pages}</span>
              <button type="button" className="secondary" disabled={page + 1 >= pages} onClick={() => go(page + 1)}>{t('Forward')}</button>
            </div>
          )}
        </>
      )}
    </>
  )
}
