import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { QUIET_REPLY_KEY, quietReplyUntil, setQuietReplies } from '../state/quietReplies'

export function QuietRepliesSetting() {
  const [until, setUntil] = useState(() => quietReplyUntil())
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const refresh = () => setUntil(quietReplyUntil())
    const follow = (event: StorageEvent) => { if (event.key === null || event.key === QUIET_REPLY_KEY) refresh() }
    const timer = until === null ? undefined : window.setTimeout(refresh, Math.max(0, until - Date.now()))
    window.addEventListener('storage', follow)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('storage', follow)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [until])
  return <>
    <dt data-setting="notifications.quietReplies">{t('Routine reply alerts')}</dt>
    <dd>
      <button type="button" className="secondary" onClick={() => {
        setFailed(!setQuietReplies(quietReplyUntil() === null))
        setUntil(quietReplyUntil())
      }}>{until === null ? t('Pause reply alerts for one hour') : t('Resume reply alerts')}</button>
      <p className="meta" role="status">{failed ? t('Could not save this setting.') : until === null
        ? t('Pauses successful replies on this computer only. Questions, approvals, and failures are unaffected.')
        : t('Reply alerts paused until {time}.', {time: new Date(until).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'})})}</p>
    </dd>
  </>
}
