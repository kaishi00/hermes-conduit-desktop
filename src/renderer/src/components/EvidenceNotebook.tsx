import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { appendCitation, disagreement, emptyNotebook, evidenceText, grouped, maxCitations, maxText, notebookJson, readNotebook, type Notebook } from '../state/evidenceNotebook'
import { exportName } from '../state/cardExport'
import { usePageDialogs } from '../state/dialogs'
import './evidenceNotebook.css'

export function EvidencePreview({ text, truncated }: { text: string; truncated?: boolean }) {
  const book = useMemo(() => readNotebook(text, truncated), [text, truncated])
  // Never claim a partial or future-format file is a complete notebook, or offer a lossy re-save.
  if (!book) return <><p role="status">{t('Cannot read the complete evidence notebook.')}</p><pre className="ws-code" tabIndex={0}>{text.slice(0,maxText)}</pre></>
  return <Editor key={text} initial={book} />
}
export function NewEvidenceNotebook() {
  const [selected, setSelected] = useState<Notebook | null>(null)
  const [note, setNote] = useState('')
  const generation = useRef(0)
  const dirty = useRef(false)
  const { ask } = usePageDialogs()
  const choose = async (file: File) => {
    const ticket = ++generation.current
    setNote('')
    let book: Notebook | null = null
    try {
      // Refuse oversize input before reading any bytes. Opening never uploads, fetches links or touches a host.
      if (file.size <= 4 * maxText) book = readNotebook(await file.text())
    } catch { /* Leave the current selection intact. */ }
    if (ticket !== generation.current) return
    if (book) { dirty.current = false; setSelected(book) }
    else setNote(t('Cannot read the complete evidence notebook.'))
  }
  return <details className="evidence-new">
    <summary>{t('Evidence notebook')}</summary>
    {selected ? <>
      <Editor initial={selected} onDirty={() => { dirty.current = true }} onStored={() => { dirty.current = false }} />
      <button className="secondary" onClick={async () => {
        if (dirty.current && !(await ask(t('Discard unsaved changes?')))) return
        dirty.current = false; generation.current++; setSelected(null); setNote('')
      }}>{t('Done')}</button>
    </> : <>
      <button className="secondary" onClick={() => { generation.current++; setNote(''); setSelected(emptyNotebook) }}>{t('New evidence notebook')}</button>
      <label>{t('Open File')} <input type="file" accept=".evidence.json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void choose(file)
      }} /></label>
      <p role="status">{note}</p>
    </>}
  </details>
}
function Editor({initial, onDirty, onStored}: {initial: Notebook; onDirty?: () => void; onStored?: () => void}) {
  const [book, setBook] = useState(initial)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const choices = useId()
  const groups = useMemo(() => grouped(book), [book])
  const commit = async (name: string, content: string, success?: () => void) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setStatus('')
    try {
      const saved = await window.conduit.saveBytes(name, new TextEncoder().encode(content).buffer)
      if (!mounted.current) return
      if (saved === true) { success?.(); setStatus(t('Saved')) }
      else if (saved !== false) { setStatus(t('Could not save the notebook. Your entries are unchanged.')) }
    } catch { if (mounted.current) setStatus(t('Could not save the notebook. Your entries are unchanged.')) }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  return <section className="evidence-notebook" aria-label={t('Evidence notebook')} tabIndex={0}>
    <h3>{book.title || t('Evidence notebook')}</h3>
    <p className="meta">{t('Keep a local copy. Quoted sources are supplied by you, not verified by Conduit.')}</p>
    {[...groups].map(([claim, rows]) => <section key={claim}>
      <h4>{claim}</h4>
      {disagreement(rows) && <strong>{t('Sources disagree')}</strong>}
      {rows.map(({entry, ref}) => <details key={ref}><summary>[{ref}] {entry.stance === 'supports' ? t('Supports') : t('Challenges')}: {entry.source}</summary>
        <p>{t('Version')}: {entry.version} · {t('Reference')}: {entry.locator} · <time dateTime={entry.capturedAt}>{entry.capturedAt}</time></p>
        <blockquote>{entry.quote}</blockquote>
      </details>)}
    </section>)}
    {book.citations.length > 0 && <button className="secondary" disabled={busy} onClick={() => void commit(exportName(book.title, 'sources.txt'), evidenceText(book))}>{t('Export evidence as text…')}</button>}
    {book.citations.length < maxCitations && <form onInput={onDirty} onSubmit={e => {
      e.preventDefault()
      if (pending.current) return
      const form = e.currentTarget, data = new FormData(form)
      const field = (key: string) => String(data.get(key) ?? '')
      const next = appendCitation(book, field('title').trim(), {claim: field('claim').trim(), stance: field('stance') === 'challenges' ? 'challenges' : 'supports', source: field('source').trim(), version: field('version').trim(), locator: field('locator').trim(), capturedAt: new Date().toISOString(), quote: field('quote')})
      if (!next) { setStatus(t('Check the fields or start a smaller notebook.')); return }
      void commit(exportName(next.title, 'evidence.json'), notebookJson(next), () => { setBook(next); form.reset(); onStored?.() })
    }}>
      <fieldset disabled={busy}>
        <legend>{t('Add evidence')}</legend>
        <label>{t('Title')}<input name="title" key={book.title} required maxLength={180} defaultValue={book.title} /></label>
        <label>{t('Claim')}<input name="claim" list={choices} required maxLength={480} /></label>
        <datalist id={choices}>{[...groups.keys()].map(claim => <option key={claim} value={claim} />)}</datalist>
        <label><span id={choices+'-stance'}>{t('Status')}</span><select name="stance" aria-labelledby={choices+'-stance'}><option value="supports">{t('Supports')}</option><option value="challenges">{t('Challenges')}</option></select></label>
        <label>{t('Source')}<input name="source" placeholder="https://…" required maxLength={2048} /></label>
        <label>{t('Version')}<input name="version" placeholder="v1.2" required maxLength={240} /></label>
        <label>{t('Reference')}<input name="locator" placeholder="§2 · 00:15" required maxLength={480} /></label>
        <label>{t('Quote')}<textarea name="quote" required maxLength={8000} /></label>
        <button className="primary" type="submit">{t('Save a copy…')}</button>
      </fieldset>
    </form>}
    <p role="status">{status}</p>
  </section>
}
