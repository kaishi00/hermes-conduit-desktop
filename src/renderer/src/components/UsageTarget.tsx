import { useState } from 'react'
import { t } from '@shared/i18n'
import { countLabel } from '../state/usage'
import { tokenTarget } from '../state/usageTarget'

/** A what-if target tied to this selected host/profile/period only. Never a provider rate limit. */
export function UsageTarget({ tokens, at, language }: { tokens: number | null; at: number | null; language?: string }) {
  const [goal, setGoal] = useState('')
  const target = tokenTarget(goal)
  return <section className="pset-section">
    <h2>{t('Token target for this period')}</h2>
    <label className="pset-row">
      <span>{t('Input and output token target')}</span>
      <input aria-label={t('Input and output token target')} type="text" inputMode="numeric" value={goal} maxLength={15} onChange={e=>setGoal(e.target.value)} />
    </label>
    <p className="meta">{t('Temporary target for recorded tokens in sessions started within this period, for the selected profile.')}</p>
    <p className="meta">{t('Excludes separately counted cache reads and auxiliary calls. Not a spending or usage limit.')}</p>
    <p className="meta" role="status">{goal && !target ? t('Enter a positive whole number of tokens.') : tokens === null || at === null
      ? t('Refresh for recorded session totals.')
      : target === null ? t('Enter a target to compare recorded use.')
      : tokens >= target
        ? t('Target reached: {used} of {target} tokens.', {used:countLabel(tokens,language),target:countLabel(target,language)})
        : t('{remaining} tokens below target.', {remaining:countLabel(target-tokens,language)})}</p>
    {tokens !== null && at !== null ? <p className="meta">{t('Read at {time}.', {time:new Date(at).toLocaleString(language)})}</p> : null}
  </section>
}
