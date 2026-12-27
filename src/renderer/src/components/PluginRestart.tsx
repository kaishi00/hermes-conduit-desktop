import { t } from '@shared/i18n'
import { hostBusy, startRestart, useHostActions } from '../state/hostActions'
import { RestartStatus } from './HostActions'

/**
 * Asks for the gateway restart a plugin change waits for: on the Plugins tab and on Check for Updates'
 * sheet. `changed` is when the last such change landed (`restartMark`), null for none. It goes once a
 * restart asked for after that is back, whoever asked, and stays when one failed (hermes-conduit issue 5482).
 */
export function PluginRestart({
  host,
  changed,
  held,
  request
}: {
  host?: string
  changed: number | null
  /** Changes still on their way, which a restart would cut off. */
  held: boolean
  request: (method: 'GET' | 'POST', path: string) => Promise<unknown>
}) {
  const { restart, restartedFrom } = useHostActions(host ?? '')
  if (changed === null || changed < restartedFrom) return null
  return (
    <>
      <div className="cap-restart">
        <span>{t('Restart the gateway to apply plugin changes.')}</span>
        {host ? (
          <button type="button" className="secondary" disabled={held || hostBusy(host)} onClick={() => void startRestart(host, request)}>
            {t('Restart Hermes')}
          </button>
        ) : null}
      </div>
      {restart.kind === 'restarted' ? null : <RestartStatus state={restart} />}
    </>
  )
}
