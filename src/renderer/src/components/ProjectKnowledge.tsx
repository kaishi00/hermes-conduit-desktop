import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { PROJECT_INSTRUCTIONS_MAX, PROJECT_REFERENCES_MAX, projectKnowledgeDraft, projectReferenceList, readProjectKnowledge, saveProjectKnowledge } from '../state/projectKnowledge'
import './projectKnowledge.css'

export function ProjectKnowledge({ storageKey, canStart, onOpenDraft }: {
  storageKey: string; canStart: boolean; onOpenDraft: (context: string) => void
}) {
  const [saved, setSaved] = useState(() => readProjectKnowledge(localStorage, storageKey))
  const [editing, setEditing] = useState(false)
  const draft = projectKnowledgeDraft(saved)
  return (
    <div className="project-knowledge">
      <button type="button" className="secondary" onClick={() => setEditing(true)}>{t('Project Knowledge')}</button>
      {draft ? <button type="button" className="link" disabled={!canStart} onClick={() => onOpenDraft(draft)}>{t('New chat with context')}</button> : null}
      {editing ? <KnowledgeForm storageKey={storageKey} onCancel={() => setEditing(false)} onSaved={() => {
        setSaved(readProjectKnowledge(localStorage, storageKey))
        setEditing(false)
      }} /> : null}
    </div>
  )
}

function KnowledgeForm({ storageKey, onCancel, onSaved }: {
  storageKey: string; onCancel: () => void; onSaved: () => void
}) {
  const [initial] = useState(() => readProjectKnowledge(localStorage, storageKey))
  const [instructions, setInstructions] = useState(initial.instructions)
  const [files, setFiles] = useState(initial.files.join('\n'))
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  const invalid = !projectReferenceList(files)
  return (
    <dialog ref={dialog} className="project-knowledge-dialog" aria-labelledby="project-knowledge-title"
      onCancel={event => { event.preventDefault(); onCancel() }}>
      <form onSubmit={event => {
        event.preventDefault()
        if (invalid) return
        if (saveProjectKnowledge(localStorage, storageKey, instructions, files)) onSaved()
        else setFailed(true)
      }}>
        <h2 id="project-knowledge-title">{t('Project Knowledge')}</h2>
        <p>{t('Kept on this computer and only added when you open a chat with this context. Hermes memory rules do not change.')}</p>
        <label>{t('Project instructions')}
          <textarea autoFocus rows={5} value={instructions} maxLength={PROJECT_INSTRUCTIONS_MAX} onChange={event => setInstructions(event.target.value)} />
        </label>
        <label>{t('Reference files (one relative path per line)')}
          <textarea rows={4} value={files} maxLength={PROJECT_REFERENCES_MAX} aria-invalid={invalid || undefined}
            aria-describedby={invalid ? 'project-references-error' : undefined} onChange={event => setFiles(event.target.value)} />
        </label>
        {invalid ? <p role="alert" id="project-references-error">{t('Use up to 12 paths inside this project. Do not include secret files.')}</p> : null}
        {failed ? <p role="alert">{t('Couldn’t save project knowledge.')}</p> : null}
        <footer>
          <button className="secondary" type="button" onClick={onCancel}>{t('Cancel')}</button>
          <button className="primary" type="submit" disabled={invalid}>{t('Save')}</button>
        </footer>
      </form>
    </dialog>
  )
}

