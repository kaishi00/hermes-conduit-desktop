import { useMemo } from 'react'
import { t } from '@shared/i18n'
import { documentChanges, type DocumentChange } from '../state/documentChanges'
import './documentChanges.css'

const visible = (text: string) => text.replaceAll('\r', '␍').replace(/\n$/, '↵')

/** Only compare the text this editor already has. Never render these lines as Markdown. */
export function DocumentChanges({ earlier, draft, jump }: { earlier: string; draft: string; jump: (edit: DocumentChange) => void }) {
  const edits = useMemo(() => documentChanges(earlier, draft), [earlier, draft])
  return (
    <div className="document-editor-preview document-changes" role="region" aria-label={t('Changes')} tabIndex={0}>
      {edits.length === 0 ? <span className="meta">{t('No lines changed.')}</span> : null}
      {edits.map((edit, index) => (
        <section key={edit.currentLine}>
          <div className="document-change-head">
            <strong>{t('Change')} {index + 1} / {edits.length}</strong>
            <button type="button" className="secondary" onClick={() => jump(edit)}>
              {t('Go to')} #{edit.currentLine}
            </button>
          </div>
          {edit.earlier && <div className="document-change-before">
            <span>− {t('Earlier')} · {edit.earlierLine}</span>
            <pre dir="auto">{visible(edit.earlier)}</pre>
          </div>}
          {edit.current && <div className="document-change-after">
            <span>+ {t('Your changes')} · {edit.currentLine}</span>
            <pre dir="auto">{visible(edit.current)}</pre>
          </div>}
        </section>
      ))}
    </div>
  )
}
