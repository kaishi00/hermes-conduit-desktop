import { t } from '@shared/i18n'
import { glyphs } from '../state/shortcuts'
import { Icon } from './icons'

/** The « at the top of the chat list that hides it (Eric, 2026-11-20); the » atop the rail brings it back. */
export function HideListButton({ onHide }: { onHide: () => void }) {
  const keys = glyphs('toggle-sidebar', window.conduit.platform === 'darwin')
  return (
    <button className="round hide-list" aria-label={t('Hide Sidebar')} title={t('Hide Sidebar')} data-tip-keys={keys} onClick={onHide}>
      <Icon name="chevronsLeft" />
    </button>
  )
}
