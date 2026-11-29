import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { browserKey, type BotGuard, type GuardKind, type GuardLevel } from '@shared/sharedBrowser'
import { ask } from '../state/dialogs'
import { Select } from './Select'

/** What a kind of held press is called in the list of what's always allowed. */
export function guardKindName(kind: GuardKind): string {
  return kind === 'spend' ? t('Buying') : kind === 'send' ? t('Sending and posting') : kind === 'delete' ? t('Deleting and cancelling') : t('Any press')
}

/**
 * Settings › Browser: each bot's guard in the browser it shares with the
 * user (main/sharedBrowserGuard.ts). A bot's press that buys, sends or
 * deletes waits for the user's OK on a card (Eric, 2026-11-29: enforced, with
 * the user able to override); here they pick what's asked about, take back an
 * "always allow", and clear a bot's browsing data. Kept per dashboard and
 * bot, as each bot's browser is.
 */
export function SharedBrowserSetting({ bots, host }: { bots: readonly { name: string; title: string }[]; host: string }) {
  const [picked, setPicked] = useState('')
  const bot = bots.find(each => each.name === picked) ?? bots[0]
  const key = host && bot ? browserKey(host, bot.name) : null
  const [guard, setGuard] = useState<BotGuard | null>(null)
  const [cleared, setCleared] = useState<string | null>(null)
  useEffect(() => {
    setGuard(null)
    setCleared(null)
    if (!key) return
    let current = true
    void window.conduit.browser
      .guard(key)
      .then(read => current && setGuard(read))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [key])
  if (!key || !bot) return null
  const name = bot.title || bot.name
  const setLevel = (level: string) => void window.conduit.browser.setGuardLevel(key, level as GuardLevel).then(setGuard).catch(() => undefined)
  const forget = (site: string, kind: GuardKind) => void window.conduit.browser.forgetAllowance(key, site, kind).then(setGuard).catch(() => undefined)
  const clear = async () => {
    if (!(await ask(`${t('Clear {bot}’s browsing data?', { bot: name })}\n\n${t('This closes its tabs and signs its browser out of every site.')}`, { confirm: t('Clear'), destructive: true }))) return
    await window.conduit.browser.clear(key).catch(() => undefined)
    setCleared(key)
  }
  return (
    <section className="settings-group">
      <h2>{t('Browser')}</h2>
      <dl className="settings-card browser-setting">
        {bots.length > 1 && (
          <>
            <dt data-setting="main.browserBot">{t('Bot')}</dt>
            <dd>
              <Select value={bot.name} onChange={setPicked} aria-label={t('Bot')}>
                {bots.map(each => (
                  <option key={each.name} value={each.name}>
                    {each.title || each.name}
                  </option>
                ))}
              </Select>
              <p className="meta">{t('Each bot has a browser of its own: its tabs, its sign-ins, and what it may do there without asking.')}</p>
            </dd>
          </>
        )}
        <dt data-setting="main.browserGuard">{t('Ask before the bot presses')}</dt>
        <dd>
          <Select value={guard?.level ?? 'ask'} onChange={setLevel} disabled={!guard} aria-label={t('Ask before the bot presses')}>
            <option value="ask">{t('What buys, sends or deletes')}</option>
            <option value="every">{t('Everything')}</option>
            <option value="never">{t('Nothing (never ask)')}</option>
          </Select>
          <p className="meta">
            {guard?.level === 'never'
              ? t('{bot} can buy, send and delete in its browser without asking you.', { bot: name })
              : t('A press that’s held waits for your OK on a card in the chat, and nothing is pressed until you answer. Your own clicks are never held.')}
          </p>
        </dd>
        <dt data-setting="main.browserAllowed">{t('Always allowed')}</dt>
        <dd>
          {guard?.always.length ? (
            <ul className="browser-allowed">
              {guard.always.map(allowed => (
                <li key={`${allowed.site} ${allowed.kind}`}>
                  <span className="selectable">{allowed.site}</span>
                  <span className="meta">{guardKindName(allowed.kind)}</span>
                  <button className="secondary" onClick={() => forget(allowed.site, allowed.kind)} aria-label={t('Remove {name}', { name: `${allowed.site}, ${guardKindName(allowed.kind)}` })}>
                    {t('Remove')}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="meta">{t('Nothing yet. “Always allow” on a card adds its site here.')}</p>
          )}
          {guard?.level === 'every' && guard.always.length > 0 && <p className="meta">{t('Not used while the bot asks before everything.')}</p>}
        </dd>
        <dt data-setting="main.browserData">{t('Browsing data')}</dt>
        <dd>
          <button className="secondary danger" onClick={() => void clear()}>{t('Clear Browsing Data…')}</button>
          <p className="meta">{cleared === key ? t('Cleared.') : t('Closes {bot}’s tabs and signs its browser out of every site.', { bot: name })}</p>
        </dd>
      </dl>
    </section>
  )
}
