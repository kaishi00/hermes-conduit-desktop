import { t } from '@shared/i18n'
import { Select } from './Select'

/** Code changes only its terminal browser's profile, never the current chat. */
export function CodeBotPicker({ bots, profile, connected, onPick }: {
  bots: readonly { name: string; title: string }[] | null
  profile: string
  connected: boolean
  onPick: (profile: string) => void
}) {
  if (!bots || !(bots.length > 1 || (bots.length === 1 && bots[0].name !== profile))) return null
  return <Select aria-label={t('Profile')} value={profile} disabled={!connected} onChange={next => {
    if (connected && next !== profile && bots.some(bot => bot.name === next)) onPick(next)
  }}>
    {bots.map(bot => <option key={bot.name} value={bot.name}>{bot.title}</option>)}
    {!bots.some(bot => bot.name === profile) ? <option value={profile} disabled>{profile}</option> : null}
  </Select>
}

/** Retain the key off Code: a roster refresh must not replace the ordinary chat's Workbench. */
export function codePanelKey(previous: string | undefined, inCode: boolean, chosen: string | undefined, gone: boolean): string | undefined {
  return inCode ? (chosen === undefined ? undefined : JSON.stringify([chosen, gone])) : previous
}
