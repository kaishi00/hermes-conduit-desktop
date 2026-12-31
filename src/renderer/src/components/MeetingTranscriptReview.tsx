import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { MAX_TRANSCRIPT_BYTES, isSourceLabel, parseMeetingTranscript, type Cue, type NoteKind } from '../state/meetingTranscript'
import '../styles/meetingTranscript.css'

const pageSize = 24
const label = (type: NoteKind) => type === 'decision' ? t('Decision') : type === 'action' ? t('Action item') : t('Note')
const source = (c: Cue) => `#${c.id} · ${c.start} → ${c.end}${c.speaker ? ' · ' + c.speaker : ''}`

/** Draft is scoped to this dialog's lifetime. Choosing a local file never attaches it to a chat or invokes a provider. */
export function MeetingTranscriptReview() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <button className="secondary" ref={trigger} onClick={() => setOpen(true)}>{t('Review meeting transcript')}</button>
    {open ? <Review onClose={() => { setOpen(false); trigger.current?.focus() }} /> : null}
  </>
}

function Review({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const epoch = useRef(0)
  const [allowed, setAllowed] = useState(false)
  const [cues, setCues] = useState<Cue[]>([])
  const [name, setName] = useState('')
  const [picks, setPicks] = useState<Record<number, NoteKind>>({})
  const [page, setPage] = useState(0)
  const [preview, setPreview] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const goTo = useRef<number | null>(null)
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => { epoch.current++; el?.close() }
  }, [])
  useEffect(() => {
    if (preview || goTo.current === null) return
    dialog.current?.querySelector<HTMLSelectElement>(`[data-cue="${goTo.current}"]`)?.focus()
    goTo.current = null
  }, [preview, page])
  const finish = () => { epoch.current++; dialog.current?.close(); onClose() }
  const reset = () => {
    epoch.current++; setAllowed(false); setCues([]); setName(''); setPicks({}); setPage(0); setPreview(false); setNotice(''); setBusy(false)
  }
  async function read(file?: File) {
    if (!file || !allowed) return
    const token = ++epoch.current
    setCues([]); setPicks({}); setName(''); setPage(0); setPreview(false); setNotice(''); setBusy(true)
    try {
      if (!isSourceLabel(file.name) || !/\.vtt$/i.test(file.name) || file.size >= MAX_TRANSCRIPT_BYTES) throw new Error()
      const bytes = await file.arrayBuffer()
      if (token !== epoch.current) return
      const parsed = parseMeetingTranscript(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      if (!parsed) throw new Error()
      setCues(parsed); setName(file.name)
    } catch {
      if (token === epoch.current) setNotice(t('Use a UTF-8 WebVTT file under 1 MB with one speaker per cue.'))
    } finally {
      if (token === epoch.current) setBusy(false)
    }
  }
  const selected = cues.filter(c => picks[c.id])
  async function copy() {
    if (!preview || !allowed || !selected.length) return
    const token = epoch.current
    try {
      await navigator.clipboard.writeText([name, ...selected.map(c => `${label(picks[c.id]!)} · ${source(c)}\n${c.quote}`)].join('\n\n'))
      if (token === epoch.current) setNotice(t('Copied'))
    } catch { if (token === epoch.current) setNotice(t("Couldn't copy")) }
  }
  return <dialog ref={dialog} className="meeting-transcript-review" aria-labelledby="meeting-transcript-title"
    onCancel={e => { e.preventDefault(); finish() }}>
    <div className="meeting-review-head">
      <h2 id="meeting-transcript-title">{t('Review meeting transcript')}</h2>
      <button className="secondary" onClick={finish}>{t('Close')}</button>
    </div>
    <p>{t('Local review only. Closing discards this draft. Nothing is recorded, sent, or turned into a task.')}</p>
    <label><input type="checkbox" checked={allowed} onChange={e => e.target.checked ? setAllowed(true) : reset()} /> {t('I have permission to use this transcript.')}</label>
    {allowed && !cues.length ? <label className="meeting-review-file">WebVTT (.vtt)
      <input type="file" accept=".vtt,text/vtt" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; void read(file) }} />
    </label> : null}
    {busy ? <p role="status">{t('Loading…')}</p> : null}
    {cues.length ? <>
      <h3>{name}</h3>
      {!preview ? <>
        <p>{t('Choose which quotes to include. A suggested label is not an approval.')}</p>
        <ol start={page * pageSize + 1} className="meeting-review-cues">
          {cues.slice(page * pageSize, (page + 1) * pageSize).map(c => <li key={c.id}>
            <strong>{source(c)}</strong><p>{c.quote}</p>
            {c.suggestion ? <span>{t('Suggested: {label}', { label: label(c.suggestion) })} </span> : null}
            <select data-cue={c.id} aria-label={t('Include quote {number} as', { number: String(c.id) })}
              value={picks[c.id] ?? ''} onChange={e => {
                const kind = e.target.value
                setPicks(previous => { const next = { ...previous }; if (kind === 'action' || kind === 'decision' || kind === 'note') next[c.id] = kind; else delete next[c.id]; return next })
              }}>
              <option value="">{t('Skip')}</option>
              {(['note', 'decision', 'action'] as const).map(k => <option key={k} value={k}>{label(k)}</option>)}
            </select>
          </li>)}
        </ol>
        <div className="meeting-review-controls">
          {cues.length > pageSize ? <>
            <button className="secondary" aria-label={t('Previous page')} disabled={page === 0} onClick={() => setPage(p => p - 1)}>←</button>
            <span>{page + 1} / {Math.ceil(cues.length / pageSize)}</span>
            <button className="secondary" aria-label={t('Next page')} disabled={(page + 1) * pageSize >= cues.length} onClick={() => setPage(p => p + 1)}>→</button>
          </> : null}
          <button className="primary" disabled={!selected.length} onClick={() => { setPreview(true); setNotice('') }}>{t('Review')} ({selected.length})</button>
        </div>
      </> : <>
        <ol className="meeting-review-cues">{selected.map(c => <li key={c.id}><strong>{label(picks[c.id]!)}</strong>
          <p>{c.quote}</p><button className="link-button" onClick={() => { goTo.current = c.id; setPage(Math.floor((c.id - 1) / pageSize)); setPreview(false); setNotice('') }}>{source(c)}</button>
        </li>)}</ol>
        <div className="meeting-review-controls"><button className="secondary" onClick={() => { setPreview(false); setNotice('') }}>{t('Back')}</button>
          <button className="primary" onClick={() => void copy()}>{t('Copy reviewed notes')}</button></div>
      </>}
    </> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </dialog>
}
