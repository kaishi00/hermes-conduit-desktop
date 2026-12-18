import { createContext, useContext, type ReactNode, useEffect, useReducer, useRef, useState } from 'react'
import {
  editDeck,
  editableHistory,
  MAX_EDITABLE_HTML_BYTES,
  MAX_EDITABLE_SLIDES,
  MAX_SLIDE_BODY,
  MAX_SLIDE_TITLE,
  readEditablePresentation,
  renderEditablePresentation,
  type EditableSlide
} from '@shared/editablePresentation'
import { presentationPrelude } from '@shared/livePresentation'
import { t } from '@shared/i18n'
import { usePageDialogs } from '../state/dialogs'
import { OverWindow } from './OverWindow'
import { PageFull } from './PagePreview'

// A local draft belongs to the window. A section switch or a refreshed chat can
// remove its launcher while the editor (or its presentation) is still open.
type Draft = { initial?: readonly EditableSlide[] }
const PresentationContext = createContext<{ open: (draft: Draft) => void; active: boolean } | null>(null)
export const usePresentationEditor = () => useContext(PresentationContext)

export function PresentationHost({ children }: { children?: ReactNode }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  return (
    <PresentationContext.Provider value={{ open: setDraft, active: draft !== null }}>
      {children}
      {draft && <EditablePresentation initial={draft.initial} onClose={() => setDraft(null)} />}
    </PresentationContext.Provider>
  )
}

function EditablePresentation({ initial, onClose }: { initial?: readonly EditableSlide[]; onClose: () => void }) {
  const { ask } = usePageDialogs()
  const [history, dispatch] = useReducer(editDeck, initial, editableHistory)
  const { slides, index } = history.current
  const active = slides[index]!
  const [saved, setSaved] = useState(() => JSON.stringify(history.current.slides))
  const [presenting, setPresenting] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const current = JSON.stringify(slides)
  const dirty = current !== saved
  // Fit the top-level dialog's existing keyboard conventions and restore the triggering control.
  useEffect(() => {
    const previous = document.activeElement
    dialog.current?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  useEffect(() => {
    // App supplies a themed PageFull instead of our editor while slides present.
    if (!presenting) dialog.current?.focus()
  }, [presenting])

  const confirmDiscard = async () =>
    !dirty || await ask(t('Discard changes to this presentation?'), { confirm: t('Discard'), destructive: true })

  async function close() {
    if (pending.current) return
    pending.current = true
    try {
      if (await confirmDiscard()) onClose()
    } finally {
      pending.current = false
    }
  }

  async function openFile(file: File) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setNotice('')
    try {
      const model = file.size <= MAX_EDITABLE_HTML_BYTES ? readEditablePresentation(await file.text()) : null
      if (!model) {
        setNotice(t('Open an HTML presentation exported by Conduit.'))
        return
      }
      if (!await confirmDiscard()) return
      dispatch({ type: 'replace', slides: model })
      setSaved(JSON.stringify(model))
    } catch {
      setNotice(t('Open an HTML presentation exported by Conduit.'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function download() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setNotice('')
    const html = renderEditablePresentation(slides)
    const filename = slides[0]?.title.normalize('NFC').trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 52).replace(/^-+|-+$/g, '') || 'presentation'
    try {
      if (await window.conduit.saveBytes(filename + '.html', new TextEncoder().encode(html).buffer)) setSaved(current)
    } catch {
      setNotice(t('Couldn’t save the presentation.'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function present() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setNotice('')
    const prelude = presentationPrelude({ previous: t('Previous slide'), next: t('Next slide'), count: t('Slide'), navigation: t('Slide navigation') })
    try {
      const url = await window.conduit.pageUrl(renderEditablePresentation(slides) + prelude, false)
      if (url) setPresenting(url)
      else setNotice(t('This page is too large to show here.'))
    } catch {
      setNotice(t('This page is too large to show here.'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (presenting) return <PageFull url={presenting} name={slides[0]?.title || t('Presentation editor')} onClose={() => setPresenting(null)} />
  return (
    <OverWindow>
      <div className="page-full editable-presentation"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('Presentation editor')}
        tabIndex={-1}
        onKeyDown={event => {
          if (event.key === 'Tab') {
            const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not([hidden]):not(:disabled),textarea:not(:disabled)')]
            const first = stops[0], last = stops[stops.length - 1]
            if (first && last && ((event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) ||
                (!event.shiftKey && document.activeElement === last))) {
              event.preventDefault()
              ;(event.shiftKey ? last : first).focus()
            }
          }
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.stopPropagation()
            void close()
          }
        }}
      >
        <header className="page-full-head editable-presentation-toolbar">
          <strong className="spacer">{t('Presentation editor')}</strong>
          <button className="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>{t('Open HTML')}</button>
          <input
            ref={fileInput}
            hidden
            type="file"
            aria-label={t('Open HTML')}
            accept=".html,.htm,text/html"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void openFile(file)
            }}
          />
          <button className="secondary" disabled={busy || !history.undo.length} onClick={() => dispatch({ type: 'undo' })}>{t('Undo')}</button>
          <button className="secondary" disabled={busy || !history.redo.length} onClick={() => dispatch({ type: 'redo' })}>{t('Redo')}</button>
          <button className="secondary" disabled={busy} onClick={() => void present()}>{t('Present slides')}</button>
          <button className="primary" disabled={busy} onClick={() => void download()}>{t('Download HTML')}</button>
          <button className="secondary" disabled={busy} onClick={() => void close()}>{t('Done')}</button>
        </header>
        <p className="meta editable-presentation-privacy">{t('HTML downloads are local. The Live Page stays unchanged.')}</p>
        {notice ? <p className="editable-presentation-notice" role="alert">{notice}</p> : null}
        <div className="editable-presentation-grid">
          <nav className="editable-presentation-list" aria-label={t('Slide navigation')}>
            <ol>
              {slides.map((slide, i) => (
                <li key={i}>
                  <button type="button" className="secondary" aria-current={i === index ? 'true' : undefined} disabled={busy}
                    onClick={() => dispatch({ type: 'select', index: i })}>
                    <span>{i + 1}</span>
                    <span>{slide.title || t('Slide')}</span>
                  </button>
                </li>
              ))}
            </ol>
            <button className="secondary" disabled={busy || slides.length >= MAX_EDITABLE_SLIDES} onClick={() => dispatch({ type: 'add' })}>{t('Add slide')}</button>
          </nav>
          <main className="editable-presentation-main">
            <div className="editable-presentation-canvas" aria-label={t('Preview')}>
              <span className="editable-presentation-counter">{index + 1} / {slides.length}</span>
              <h2>{active.title || t('Title')}</h2>
              <p>{active.body}</p>
            </div>
            <fieldset disabled={busy} className="editable-presentation-fields">
              <label>{t('Title')}
                <input maxLength={MAX_SLIDE_TITLE} value={active.title}
                  onChange={event => dispatch({ type: 'text', field: 'title', value: event.target.value })} onBlur={() => dispatch({ type: 'blur' })} />
              </label>
              <label>{t('Text')}
                <textarea maxLength={MAX_SLIDE_BODY} rows={5} value={active.body}
                  onChange={event => dispatch({ type: 'text', field: 'body', value: event.target.value })} onBlur={() => dispatch({ type: 'blur' })} />
              </label>
              <div className="editable-presentation-actions">
                <button className="secondary" disabled={index === 0} onClick={() => dispatch({ type: 'move', by: -1 })}>{t('Move up')}</button>
                <button className="secondary" disabled={index === slides.length - 1} onClick={() => dispatch({ type: 'move', by: 1 })}>{t('Move down')}</button>
                <button className="secondary" disabled={slides.length === 1} onClick={() => dispatch({ type: 'remove' })}>{t('Remove slide')}</button>
              </div>
            </fieldset>
          </main>
        </div>
      </div>
    </OverWindow>
  )
}
