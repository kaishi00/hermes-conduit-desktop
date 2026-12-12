/** The bar a selection on the timeline composes a change in: what it is, what's selected, the words, Add or Send now. */
import type { ReactNode } from 'react'
import type { ChangeKind } from '@shared/studio'
import { t } from '@shared/i18n'
import { KindSwitch } from './KindSwitch'

export function Compose({
  kind,
  onKind,
  what,
  text,
  onText,
  onAdd,
  onCancel,
  placeholder,
  busy,
  children
}: {
  kind: ChangeKind
  onKind: (k: ChangeKind) => void
  what: string
  text: string
  onText: (s: string) => void
  onAdd: (now: boolean) => void
  onCancel: () => void
  placeholder: string
  busy?: boolean
  children?: ReactNode
}) {
  return (
    <div className="compose">
      <KindSwitch kind={kind} onKind={onKind} />
      <span className="what" title={what}>
        {what}
      </span>
      {children}
      <input
        value={text}
        autoFocus
        placeholder={placeholder}
        onChange={e => onText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !busy) onAdd(e.ctrlKey || e.metaKey)
          if (e.key === 'Escape') onCancel()
        }}
      />
      <button className="on" disabled={busy} onClick={() => onAdd(false)}>
        {t('Add')}
      </button>
      <button disabled={busy} title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => onAdd(true)}>
        {t('Send now')}
      </button>
    </div>
  )
}
