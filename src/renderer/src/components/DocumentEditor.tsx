import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { formatDocument, type DocumentFormat } from '../state/documentFormat'
import { insertTwoSpaces, isIndentTab } from '../state/editorTab'
import { DocumentChanges } from './DocumentChanges'
import { Markdown } from './Markdown'

// Chromium selects a range without scrolling it into view. Measure the wrapped
// prefix at the same width in a temporary field, without disturbing the draft or undo.
function showEdit(field: HTMLTextAreaElement, start: number, end: number) {
  field.focus()
  // Leave the following line separate if the selection is replaced by typing.
  field.setSelectionRange(start, end > start && field.value[end - 1] === '\n' ? end - 1 : end)
  field.scrollIntoView({ block: 'nearest' })
  if (field.scrollHeight <= field.clientHeight) return
  const measure = field.cloneNode(false) as HTMLTextAreaElement
  measure.tabIndex = -1
  measure.setAttribute('aria-hidden', 'true')
  Object.assign(measure.style, {
    position: 'fixed', visibility: 'hidden', overflow: 'hidden', height: '0', minHeight: '0', width: field.clientWidth + 'px'
  })
  measure.value = field.value.slice(0, start) + '\u200b'
  field.after(measure)
  field.scrollTop = Math.max(0, measure.scrollHeight - field.clientHeight / 3)
  measure.remove()
}

/** Live formatting and a safe preview; the original Markdown remains the source of truth. */
export function DocumentEditor({
  name,
  earlier,
  draft,
  onChange,
  onSave
}: {
  name: string
  earlier: string | undefined
  draft: string
  onChange: (draft: string) => void
  onSave?: () => void
}) {
  const [pane, setPane] = useState<'preview' | 'changes' | null>('preview')
  const field = useRef<HTMLTextAreaElement>(null)
  const selection = useRef<{ start: number; end: number } | null>(null)
  useLayoutEffect(() => {
    if (!selection.current || !field.current) return
    const { start, end } = selection.current
    selection.current = null
    field.current.focus()
    field.current.setSelectionRange(start, end)
  }, [draft])
  const formatting = (kind: DocumentFormat) => {
    const open = field.current
    if (!open) return
    const next = formatDocument(draft, open.selectionStart, open.selectionEnd, kind)
    // Nothing to change (a line already marked): the selection stays as it was.
    if (next.text === draft) {
      open.focus()
      return
    }
    selection.current = next
    onChange(next.text)
  }
  const buttons = [
    ['heading', t('Heading')],
    ['bold', t('Bold')],
    ['italic', t('Italic')],
    ['link', t('Link')],
    ['list', t('Bulleted list')],
    ['table', t('Table')]
  ] as const
  return (
    <section className="document-editor" aria-label={t('Markdown document editor')}>
      <div className="document-editor-format" role="group" aria-label={t('Formatting')}>
        {buttons.map(([kind, label]) => (
          <button type="button" key={kind} className="secondary" onMouseDown={e => e.preventDefault()} onClick={() => formatting(kind)}>{label}</button>
        ))}
        <button type="button" className="secondary" aria-pressed={pane === 'preview'} onClick={() => setPane(pane === 'preview' ? null : 'preview')}>{t('Live preview')}</button>
        {earlier !== undefined && (
          <button type="button" className="secondary" aria-pressed={pane === 'changes'} onClick={() => setPane(pane === 'changes' ? null : 'changes')}>
            {t('Changes')}
          </button>
        )}
      </div>
      <div className={pane ? 'document-editor-panes split' : 'document-editor-panes'}>
        <textarea
          className="ws-editor"
          ref={field}
          aria-label={name}
          value={draft}
          spellCheck={false}
          autoFocus
          onChange={e => onChange(e.currentTarget.value)}
          onKeyDown={e => {
            if (isIndentTab(e)) {
              // Two spaces, as the Folder's plain editor indents (a nested list item).
              e.preventDefault()
              const el = e.currentTarget
              const next = insertTwoSpaces(draft, el.selectionStart, el.selectionEnd)
              selection.current = { start: next.caret, end: next.caret }
              onChange(next.draft)
              return
            }
            if (!(e.metaKey || e.ctrlKey) || e.altKey || e.nativeEvent.isComposing) return
            switch (e.key.toLowerCase()) {
              case 's':
                e.preventDefault()
                onSave?.()
                break
              case 'b':
                e.preventDefault()
                formatting('bold')
                break
              case 'i':
                e.preventDefault()
                formatting('italic')
                break
            }
          }}
        />
        {pane === 'changes' && earlier !== undefined ? (
          <DocumentChanges earlier={earlier} draft={draft} jump={({ start, end }) => {
            if (field.current) showEdit(field.current, start, end)
          }} />
        ) : pane === 'preview' ? (
          <div className="ws-markdown document-editor-preview" role="region" aria-label={t('Document preview')} tabIndex={0}>
            {/* No Conduit directives, context actions, or automatic remote image requests in a changing draft. */}
            <Markdown sent text={draft} />
          </div>
        ) : null}
      </div>
    </section>
  )
}
