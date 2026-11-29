import { t } from '@shared/i18n'
import { setPromptCacheInComposer } from '../state/promptCache'
import { usePromptCacheInComposer } from '../state/usePromptCache'

/**
 * Settings > Chat > Prompt cache: the composer's live/cold chip, kept on this computer and on by default, as
 * Hermes' own status bar shows it (hermes-agent#161103). The Context panel always says it.
 */
export function PromptCacheSetting() {
  const inComposer = usePromptCacheInComposer()
  return (
    <section className="pset-section">
      <h2>{t('Prompt cache')}</h2>
      <p className="meta">
        {t(
          "Whether your provider still holds the chat's prompt in its cache. While it's live, your next message reuses it, so it costs less and starts faster; once it's cold, the whole prompt is processed again. Hermes keeps it warm for a while between messages. Needs a Hermes newer than v0.23.5 running the Hermes gateway."
        )}
      </p>
      <div className="pset-row" data-setting="chat.promptCache">
        <span>{t('Show prompt cache in the composer')}</span>
        <label className="switch-inline">
          <input
            type="checkbox" role="switch"
            checked={inComposer}
            aria-label={t('Show prompt cache in the composer')}
            onChange={e => setPromptCacheInComposer(e.target.checked)}
          />
        </label>
      </div>
      <p className="meta">{t('Beside the context ring: Cache live with the time left, or Cache cold.')}</p>
    </section>
  )
}
