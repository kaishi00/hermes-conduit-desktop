import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { GuestLiveCall, type LivePhase } from '../../state/guestLive'

/** Why a Live call ended or didn't start, in the guest's words; null when they hung up. */
export function liveOverText(reason: string | null): string | null {
  switch (reason) {
    case null: case 'hung_up': return null
    case 'no_microphone': return t("Conduit can't use the microphone. Allow it for Conduit in your computer's privacy settings, then try again.")
    case 'live_off': return t('Live calls are off for this bot.')
    case 'live_limit': return t("This bot has no more Live calls today. Its host's settings limit them.")
    case 'not_yours': case 'revoked': case 'stale_bot': case 'access_changed': return t('The call ended because your access to this bot changed.')
    case 'live_failed': case 'unreachable': case 'unavailable': return t("The call couldn't start. Try again in a moment.")
    default: return t('The call ended. What you asked is in the chat.')
  }
}

/** A Live call in a new guest chat: consent first, then the call's own controls. Approvals and replies show in the chat. */
export function GuestLiveBar({ owner, bot, botName, request, stop, close }: {
  owner: string
  bot: string
  botName: string
  request: (words: string, marker: string, call: string, delegation: string) => Promise<unknown>
  /** Stops the request running now; absent while none is. */
  stop?: () => Promise<void>
  close: () => void
}) {
  const [{ phase, reason }, setState] = useState<{ phase: LivePhase; reason: string | null }>({ phase: 'ready', reason: null })
  const [muted, setMuted] = useState(false)
  const call = useRef<GuestLiveCall | null>(null)
  const next = useRef(request)
  next.current = request
  // Closing the chat or the window hangs up.
  useEffect(() => {
    const leave = () => call.current?.end()
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [])

  const start = () => {
    setMuted(false)
    const made = call.current = new GuestLiveCall({
      api: window.conduit.guest, owner, bot,
      request: (...args) => next.current(...args),
      onPhase: (now, why) => { if (call.current === made) setState({ phase: now, reason: why }) }
    })
    void made.start()
  }
  const why = phase === 'over' ? liveOverText(reason) : null

  return <div className="guest-classic guest-live">
    <div role="status" className="hint">
      {phase === 'ready' ? t("Live call: OpenAI hears you and speaks, on your host's OpenAI account. What you ask {bot} goes into this chat, which your host can read. Choose Call if you agree.", { bot: botName })
        : phase === 'connecting' ? t('Connecting…')
        : phase === 'over' ? why ?? t('The call ended. What you asked is in the chat.')
        : muted ? t('Muted')
        : phase === 'standby' ? t('On standby. Say something to go on.') : t('On a Live call')}
    </div>
    {phase === 'ready' || phase === 'over' ? <button className="primary" type="button" onClick={start}>{phase === 'over' ? t('Call again') : t('Call')}</button> : null}
    {phase === 'on' || phase === 'standby' ? <button className="secondary" type="button" aria-pressed={muted}
      onClick={() => { call.current?.mute(!muted); setMuted(!muted) }}>{muted ? t('Unmute microphone') : t('Mute microphone')}</button> : null}
    {stop ? <button className="secondary" type="button" onClick={() => void stop()}>{t('Stop')}</button> : null}
    <button className="secondary danger" type="button" onClick={() => { call.current?.end(); close() }}>
      {phase === 'ready' ? t('Cancel') : phase === 'over' ? t('Close') : t('End call')}
    </button>
  </div>
}
