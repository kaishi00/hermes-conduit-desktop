import { useState } from 'react'
import { t } from '@shared/i18n'

/**
 * Settings › Browser & this computer › Conduit Studio: a mode, on unless
 * turned off here (Eric 2026-12-10; Studio's home has a tip pointing here).
 * Off, Studio's window, its local server for agents and its FFmpeg search
 * don't start, and it leaves the rail; the rail's menu and the Mac's File
 * menu still name it and bring you here.
 */
export function StudioSetting({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  const set = async (next: boolean) => {
    setBusy(true)
    try {
      onChange(await window.conduit.setStudioOn(next))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="settings-group">
      <h2>{t('Conduit Studio')}</h2>
      <dl className="settings-card">
        <dt data-setting="browser.studio">{t('Direct videos your agents make')}</dt>
        <dd>
          <label className="toggle">
            <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={e => void set(e.target.checked)} />
            {t('Use Conduit Studio')}
          </label>
          <p className="meta">
            {t('Watch an agent’s scenes and clips live, point at a frame, and send changes together. Agents on this computer join it over MCP. Off, nothing of it runs.')}
          </p>
          {on ? (
            <p className="meta">
              <button className="link" onClick={() => window.conduit.openStudio()}>{t('Open Studio')}</button>
            </p>
          ) : null}
        </dd>
      </dl>
    </section>
  )
}
