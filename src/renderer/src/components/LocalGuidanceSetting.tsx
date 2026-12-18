import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'

export function LocalGuidanceSetting() {
  const [app, setApp] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const request = useRef(0)
  function stop() {
    ++request.current
    setBusy(false)
    window.conduit.pcControl.stopGuide()
  }
  useEffect(() => {
    const pc = window.conduit.pcControl
    const off = pc.onGuideStatus(value => { setStatus(value.text); setBusy(value.active) })
    const offStopped = pc.onStopped(stop)
    return () => {
      ++request.current
        pc.stopGuide()
      off()
      offStopped()
    }
  }, [])
  async function start() {
    const attempt = ++request.current
    setBusy(true)
    setStatus(t('Starting screen guidance…'))
    const accepted = await window.conduit.pcControl.guide(app.trim(), label.trim()).catch(() => false)
    if (request.current !== attempt) return
    if (!accepted) {
      setBusy(false)
      setStatus(t('Screen guidance couldn’t start.'))
    }
  }
  return (
    <>
      <dt data-setting="browser.pcGuide">{t('Point to a Mac control')}</dt>
      <dd>
        <p className="meta">{t('Enter an app and the exact name of a button or link. Bring that app forward. For up to 30 seconds, Conduit can highlight that control without screenshots, sending data, or clicking.')}</p>
        <label>{t('App name')}<input value={app} maxLength={120} disabled={busy} onChange={event => setApp(event.target.value)} /></label>
        <label>{t('Control label')}<input value={label} maxLength={120} disabled={busy} onChange={event => setLabel(event.target.value)} /></label>
        {busy ? <button className="secondary" type="button" onClick={stop}>{t('Stop')}</button>
          : <button className="secondary" type="button" disabled={!app.trim() || !label.trim()} onClick={() => void start()}>{t('Start guidance')}</button>}
        <p role="status" className="meta">{status}</p>
      </dd>
    </>
  )
}
