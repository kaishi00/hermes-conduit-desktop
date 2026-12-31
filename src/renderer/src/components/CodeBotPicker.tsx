import { useEffect, useRef } from 'react'
import { t } from '@shared/i18n'
import type { Bot } from '../state/bots'
import { Select } from './Select'

/**
 * Whose terminals Code shows. Picking a bot here leaves the open chat as it is.
 * A pick draws another screen with a picker of its own: `focused` hands that one the focus.
 */
export function CodeBotPicker({ bots, hidden, profile, connected, focused, onPick }: {
  bots: readonly Bot[]
  hidden: readonly Bot[]
  profile: string
  connected: boolean
  focused: boolean
  onPick: (profile: string) => void
}) {
  const field = useRef<HTMLSpanElement>(null)
  const takes = useRef(focused)
  useEffect(() => {
    if (takes.current) field.current?.querySelector('button')?.focus()
  }, [])
  // A chat can be with a bot the list hides: it stays pickable while it's the one shown.
  const listed = bots.some(bot => bot.name === profile) ? bots : [...bots, ...hidden.filter(bot => bot.name === profile)]
  return (
    <span className="code-bot" ref={field}>
      <Select className="language-select" aria-label={t('Bot')} value={profile} disabled={!connected} onChange={onPick}>
        {listed.map(bot => <option key={bot.name} value={bot.name}>{bot.title}</option>)}
      </Select>
    </span>
  )
}
