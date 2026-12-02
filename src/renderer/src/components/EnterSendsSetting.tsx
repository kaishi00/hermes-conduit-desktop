import { useState } from 'react'
import { t } from '@shared/i18n'
import { readEnterSends, saveEnterSends } from '../state/returnKey'

/** Settings › Keys & Quick Ask › Enter sends: the phone's Return key switch, kept on this computer (state/returnKey.ts). */
export function EnterSendsSetting() {
  const [on, setOn] = useState(readEnterSends)
  const mac = window.conduit.platform === 'darwin'
  return (
    <>
      <dt data-setting="keys.enterSends">{t('Enter sends')}</dt>
      <dd>
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            checked={on}
            onChange={e => {
              saveEnterSends(e.target.checked)
              setOn(e.target.checked)
            }}
          />
          {t('Enter sends')}
        </label>
        <p className="meta">
          {on
            ? t('Enter sends and Shift Enter starts a new line.')
            : mac
              ? t('Enter starts a new line and ⌘ Enter sends.')
              : t('Enter starts a new line and Ctrl Enter sends.')}
        </p>
      </dd>
    </>
  )
}
