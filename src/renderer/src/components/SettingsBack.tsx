import { createContext, useContext } from 'react'
import { t } from '@shared/i18n'
import { Icon } from './icons'

/**
 * Whether a Settings page draws its own Back. Settings' sidebar always shows
 * where you are, so a page there has one only while a search's results wait
 * behind it; anywhere else (Pulse settings behind the Pulse page's gear) it
 * always has one.
 */
export const SettingsBackShown = createContext(true)

/** A Settings page's Back, before its title: shown unless Settings' sidebar makes it needless. */
export function SettingsBack({ onBack }: { onBack: () => void }) {
  if (!useContext(SettingsBackShown)) return null
  return (
    <button className="staged-remove" aria-label={t('Back')} title={t('Back')} onClick={onBack}>
      <Icon name="back" />
    </button>
  )
}
