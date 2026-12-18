import { useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { readWritingDraft, saveWritingDraft, setWritingScratch, writingRevisionPrompt, writingScratch, WRITING_DRAFT_LIMIT } from '../state/writingDrafts'

/** A plain-text copy alongside a finished reply, never a replacement for it. */
export function WritingDraft({
  host,
  draftKey,
  original,
  onClose,
  onRevision
}: {
  host: string
  draftKey: string
  original: string
  onClose: () => void
  /** Inserts the request into the composer. Never sends. */
  onRevision?: (prompt: string) => void
}) {
  const [scratch] = useState(() => writingScratch(host, draftKey))
  const [saved, setSaved] = useState(() => scratch ? scratch.expected : readWritingDraft(host, draftKey))
  const [draft, setDraft] = useState(() => scratch?.draft ?? saved ?? original)
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState<'close' | 'reset' | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const dirty = draft !== (saved ?? original)
  const [saving, setSaving] = useState(false)
  const remember = async (text: string | null) => {
    if (saving) return false
    setSaving(true)
    const outcome = await saveWritingDraft(host, draftKey, saved, text)
    setSaving(false)
    if (outcome === 'conflict') {
      setNotice(t('This draft changed in another window. Copy your edits before reopening it.'))
      return false
    }
    if (outcome === 'full') {
      setNotice(t('This dashboard has too many writing drafts. Remove an older draft before saving.'))
      return false
    }
    if (outcome !== 'saved') {
      setNotice(t('This device could not save the draft. Your edits are still here.'))
      return false
    }
    setWritingScratch(host, draftKey, null)
    setConfirm(null)
    setSaved(text)
    setNotice(text === null ? t('Draft reset') : t('Saved on this device'))
    return true
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      setNotice(t('Copied'))
    } catch {
      setNotice(t("Couldn't copy"))
    }
  }
  const close = () => {
    if (dirty) setConfirm('close')
    else onClose()
  }
  return (
    <section className="writing-draft" aria-label={t('Writing draft')}>
      <div className="writing-draft-head">
        <strong>{t('Writing draft')}</strong>
        <span className="meta">{t('This device only. The original reply stays unchanged.')}</span>
        <button type="button" className="secondary" disabled={saving} onClick={close}>{t('Close')}</button>
      </div>
      <textarea
        aria-label={t('Writing draft text')}
        ref={input}
        readOnly={saving}
        value={draft}
        maxLength={WRITING_DRAFT_LIMIT}
        onChange={e => {
          const next = e.currentTarget.value
          setWritingScratch(host, draftKey, next === (saved ?? original) ? null : { draft: next, expected: saved })
          setDraft(next)
          setNotice('')
          setConfirm(null)
        }}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            if (dirty) remember(draft)
          }
        }}
      />
      <div className="writing-draft-tools">
        <button type="button" className="primary" disabled={!dirty || saving} onClick={() => remember(draft)}>{t('Save draft')}</button>
        <button type="button" className="secondary" onClick={() => void copy()}>{t('Copy')}</button>
        {onRevision ? (
          <button type="button" className="secondary" onMouseDown={e => e.preventDefault()} onClick={() => {
            const field = input.current
            const selection = field?.value.slice(field.selectionStart, field.selectionEnd)
            if (!selection?.trim()) {
              setNotice(t('Select text in the draft before asking for a revision.'))
              field?.focus()
              return
            }
            onRevision(writingRevisionPrompt(selection))
            setNotice(t('Revision request added to the composer. Review it before sending.'))
          }}>{t('Ask Hermes to revise selection')}</button>
        ) : null}
        {dirty || saved !== null ? <button type="button" className="secondary" disabled={saving} onClick={() => setConfirm('reset')}>{t('Reset to original')}</button> : null}
      </div>
      {confirm ? (
        <div className="writing-draft-tools" role="group" aria-label={t('Discard changes?')}>
          <span>{confirm === 'close' ? t('Discard unsaved changes?') : t('Remove this draft and restore the original text?')}</span>
          <button type="button" className="secondary" disabled={saving} onClick={async () => {
            if (confirm === 'close') {
              setWritingScratch(host, draftKey, null)
              onClose()
            } else if (await remember(null)) {
              setDraft(original)
              setConfirm(null)
            }
          }}>{t('Discard')}</button>
          <button type="button" className="secondary" disabled={saving} onClick={() => {
            setConfirm(null)
            input.current?.focus()
          }}>{t('Cancel')}</button>
        </div>
      ) : null}
      <p className="meta writing-draft-status" role="status">{notice}</p>
    </section>
  )
}
