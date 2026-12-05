import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { cleanName } from '../state/botCategories'
import type { ChatCategoriesControl } from '../state/chatCategories'
import { ask, askText, useFrontDialog } from '../state/dialogs'
import { renameClosedSection } from '../state/profileGroups'
import { Icon } from './icons'
import { inSelectMenu } from './Select'

/** Fired in this window when a chat category is renamed, so ChatList keeps folded and Show-more state under the new name. */
export const CHAT_CATEGORY_RENAMED = 'conduit:chat-category-renamed'
/** Written to localStorage on rename so other windows (pop-out → main) also migrate folded and Show-more state via `storage`. */
export const CHAT_CATEGORY_RENAMED_STORAGE = 'conduit.chatCategoryRenamed'

/** Prompts for a chat category's new name, updates folded state across windows, and renames it across profiles. */
export async function promptRenameChatCategory(categories: Pick<ChatCategoriesControl, 'rename'>, old: string): Promise<boolean> {
  const name = cleanName(await askText(t('Rename Category'), old, { confirm: t('Save'), maxLength: 40 }))
  if (!name || name === old) return false
  const oldKey = `cat:${old.trim().toLowerCase()}`
  const newKey = `cat:${name.toLowerCase()}`
  renameClosedSection(oldKey, newKey)
  try {
    localStorage.setItem(CHAT_CATEGORY_RENAMED_STORAGE, JSON.stringify({ oldKey, newKey, at: Date.now() }))
  } catch {
    // Storage off: same-window event still fires below.
  }
  window.dispatchEvent(new CustomEvent<{ oldKey: string; newKey: string }>(CHAT_CATEGORY_RENAMED, { detail: { oldKey, newKey } }))
  categories.rename(old, name)
  return true
}

/** Confirms deleting a chat category (explaining what happens to its chats), then removes it. */
export async function promptDeleteChatCategory(categories: Pick<ChatCategoriesControl, 'remove'>, name: string): Promise<boolean> {
  if (!(await ask(`${t('Delete {name}?', { name })}\n\n${t('Its chats go back to the list by date.')}`, { confirm: t('Delete Category'), destructive: true }))) return false
  categories.remove(name)
  return true
}

/**
 * Rename and delete categories in one place, reached from a Category › menu (desktop#1287):
 * covers categories whose chats or bots have no visible heading in the list too (pinned,
 * archived, in another profile, or while grouped by profile).
 */
export function ManageCategoriesSheet({
  names,
  busy = false,
  onRename,
  onDelete,
  onClose
}: {
  names: readonly string[]
  busy?: boolean
  onRename: (name: string) => unknown
  onDelete: (name: string) => unknown
  onClose: () => void
}) {
  const done = useRef<HTMLButtonElement>(null)
  const frontDialog = useFrontDialog()
  const [prompting, setPrompting] = useState(false)
  const disabled = busy || prompting || !!frontDialog
  const run = async (action: () => unknown) => {
    if (disabled) return
    setPrompting(true)
    try {
      await action()
    } finally {
      setPrompting(false)
    }
  }
  // Focus once on open: a rerender after a rename or delete must not pull focus back.
  useEffect(() => {
    done.current?.focus()
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !frontDialog && !inSelectMenu(event)) {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, frontDialog, onClose])

  return (
    <div className="shortcuts-backdrop" onClick={() => !disabled && onClose()}>
      <div className="shortcuts-sheet link-sheet manage-categories-sheet" role="dialog" aria-modal="true" aria-label={t('Manage Categories')} onClick={e => e.stopPropagation()}>
        <header>
          <h2>{t('Manage Categories')}</h2>
          <span className="spacer" />
          <button ref={done} type="button" className="link" disabled={disabled} onClick={onClose}>
            {t('Done')}
          </button>
        </header>
        {names.length ? (
          <ul className="manage-categories-list">
            {names.map(name => (
              <li key={name} className="manage-categories-row">
                <Icon name="folder" className="manage-categories-icon" />
                <span className="manage-categories-name">{name}</span>
                <div className="manage-categories-actions">
                  <button type="button" className="link" aria-label={`${t('Rename')} ${name}`} disabled={disabled} onClick={() => void run(() => onRename(name))}>
                    {t('Rename')}
                  </button>
                  <button type="button" className="link danger" aria-label={`${t('Delete')} ${name}`} disabled={disabled} onClick={() => void run(() => onDelete(name))}>
                    {t('Delete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="meta">{t('No categories yet.')}</p>
        )}
      </div>
    </div>
  )
}
