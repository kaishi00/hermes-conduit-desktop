import { t } from '@shared/i18n'
import { absoluteLabel, accountStateText, liveQuota, percentLabel, relativeLabel, windowFraction, type ProviderQuota, type QuotaWindow } from '../state/usage'
import { ProviderLogo } from './ProviderLogo'

/**
 * A provider's quota as Settings > Usage draws it: its rate limit, a bar per
 * window with when it resets, and a pool's accounts. The Context panel draws
 * the chat's provider with it too (hermes-conduit issue 3847).
 */
export function WindowBar({ window: w, language, now = Date.now() }: { window: QuotaWindow; language?: string; now?: number }) {
  const fraction = windowFraction(w)
  return (
    <div className="usage-window">
      <div className="pset-row">
        <span>{w.label}</span>
        <span className="meta usage-value">{t('{percent} used', { percent: percentLabel(w.usedPercent / 100, language) })}</span>
      </div>
      <div
        className={`usage-meter${fraction >= 1 ? ' full' : fraction >= 0.8 ? ' high' : ''}`}
        role="progressbar"
        aria-label={w.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
      >
        <span style={{ width: `${fraction * 100}%` }} />
      </div>
      {w.resetsAt ? <div className="meta">{t('Resets {time}', { time: relativeLabel(w.resetsAt, now, language) })}</div> : null}
    </div>
  )
}

export function Quota({ quota, language, now = Date.now() }: { quota: ProviderQuota; language?: string; now?: number }) {
  const shown = liveQuota(quota, now)
  const accounts = shown.accounts.filter(account => !(account.agedOut && account.windows.length === 0))
  if (!shown.limit && shown.windows.length === 0 && accounts.length === 0 && shown.details.length === 0) return null
  return (
    <div className="usage-quota">
      <strong className="usage-quota-title">
        <ProviderLogo slug={shown.slug} title={shown.title} />
        {shown.title}
      </strong>
      {shown.limit?.scope === 'account' ? (
        <div className="usage-limit">
          {shown.limit.resetsAt ? t('Rate limited until {time}', { time: absoluteLabel(shown.limit.resetsAt, language) }) : t('Rate limited')}
        </div>
      ) : shown.limit?.scope === 'models' ? (
        shown.limit.models.map(entry => (
          <div key={entry.model} className="usage-limit">
            {entry.resetsAt
              ? t('{model} limited until {time}', { model: entry.model, time: absoluteLabel(entry.resetsAt, language) })
              : t('{model} limited', { model: entry.model })}
          </div>
        ))
      ) : null}
      {shown.windows.map(w => (
        <WindowBar key={w.label} window={w} language={language} now={now} />
      ))}
      {shown.details.map(line => (
        <div className="meta usage-detail" key={line}>
          {line}
        </div>
      ))}
      {accounts.map((account, index) => {
        const state = accountStateText(account, language)
        return (
          <div key={account.id} className="usage-account">
            <div className="pset-row">
              <span>{account.label || t('Account {number}', { number: index + 1 })}</span>
              {state ? <span className={account.state === 'limited' ? 'usage-limit' : 'meta'}>{state}</span> : null}
            </div>
            {account.windows.map(w => (
              <WindowBar key={w.label} window={w} language={language} now={now} />
            ))}
          </div>
        )
      })}
    </div>
  )
}
