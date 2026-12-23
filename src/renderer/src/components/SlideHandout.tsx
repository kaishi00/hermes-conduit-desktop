import { useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { validHandout, type SlideHandout } from '@shared/slideHandout'
import { usePageTheme } from '../state/pageTheme'
import { slideText } from '../state/slideText'
import './slideHandout.css'

/** Review the complete text before opening the native picker. The live frame stays mounted underneath. */
export function SlidePdf({ html }: { html: string }) {
  const theme = usePageTheme()
  const dialog = useRef<HTMLDialogElement>(null)
  const [snapshot, setSnapshot] = useState<SlideHandout | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function preview() {
    const copy = { slides: slideText(html), accent: theme?.accent ?? '', dark: theme?.light === false }
    const valid = validHandout(copy)
    setSnapshot(valid ? copy : null)
    const empty = copy.slides.findIndex(slide => !slide.length)
    setError(valid ? '' : empty >= 0 ? t('Slide') + ' ' + (empty + 1) + ' · ' + t('Empty') : t("Couldn't save the file. Try again."))
    dialog.current?.showModal()
  }
  async function save() {
    if (busy || !snapshot) return
    setBusy(true)
    setError('')
    try {
      const result = await window.conduit.saveSlideHandout(snapshot)
      if (result === 'saved') dialog.current?.close()
      if (result === 'exists') setError(t("Couldn't save") + ' · ' + t('New file name'))
      if (result === 'too-large') setError(t('This page is too large to show here.'))
      if (result === 'failed') setError(t("Couldn't save the file. Try again."))
    } catch {
      setError(t("Couldn't save the file. Try again."))
    } finally {
      setBusy(false)
    }
  }
  const label = 'PDF · ' + t('Text only')
  return (
    <>
      <button className="secondary" onClick={preview}>{label}</button>
      <dialog ref={dialog} className="slide-handout" aria-label={label} onCancel={e => { if (busy) e.preventDefault() }} onClose={() => setSnapshot(null)}>
        <div className="slide-handout-head">
          <strong>{t('Preview')} · {label}</strong>
          <button className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t('Cancel')}</button>
          {snapshot && <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save a copy…')}</button>}
        </div>
        {error && <p role="alert">{error}</p>}
        {snapshot && <div className="slide-handout-list" tabIndex={0} role="region" aria-label={t('Document preview')}>
          {snapshot.slides.map(([heading, ...lines], i) => (
            <section key={i}>
              <span className="meta">{t('Slide')} {i + 1} / {snapshot.slides.length}</span>
              <h2 dir="auto">{heading}</h2>
              {lines.map((line, j) => <p dir="auto" key={j}>{line}</p>)}
            </section>
          ))}
        </div>}
      </dialog>
    </>
  )
}
