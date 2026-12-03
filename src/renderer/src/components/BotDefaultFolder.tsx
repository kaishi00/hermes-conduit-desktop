import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { readConfig, updateConfig, valueAt, withValue, type Http } from '../state/profileConfig'
import { folderStart } from '../state/projectFolders'
import { ChooseFolder } from './NewProjectForm'

const http: Http = (method, path, body) => gateway.http(method, path, body)

/**
 * Edit Bot's Default Folder, after the phone's: the bot's own `terminal.cwd`,
 * where its chats and workstreams work unless one is moved (the composer's
 * folder chip) or a workstream is given a folder. The same key as Settings >
 * Approvals & safety > Default working directory, for this bot's profile.
 */
export function BotDefaultFolder({ bot, botName }: { bot: string; botName: string }) {
  const [folder, setFolder] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [picking, setPicking] = useState(false)
  const load = async () => {
    setLoadError(false)
    try {
      const value = valueAt(await readConfig(http, bot), 'terminal.cwd')
      setFolder(typeof value === 'string' ? value.trim() : '')
    } catch {
      setLoadError(true)
    }
  }
  useEffect(() => {
    setFolder(null)
    setPicking(false)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads again for another bot
  }, [bot])
  // `.` and `auto` are Hermes' own: the folder it runs in.
  const set = folder && folder !== '.' && folder.toLowerCase() !== 'auto' ? folder : ''
  return (
    <section className="pset-section">
      <h2>{t('Default working directory')}</h2>
      <div className="pset-row">
        <span className="bot-default-folder" title={set || undefined}>
          {folder === null ? (loadError ? '—' : t('Loading…')) : set || t('Where Hermes runs')}
        </span>
        {loadError ? (
          <button className="secondary" onClick={() => void load()}>
            {t('Try Again')}
          </button>
        ) : (
          <button className="secondary" disabled={folder === null} onClick={() => setPicking(open => !open)} aria-expanded={picking}>
            {t('Change Folder…')}
          </button>
        )}
      </div>
      {picking ? (
        <ChooseFolder
          profile={bot}
          current={set}
          start={folderStart(set || undefined, null)}
          onPick={async path => {
            await updateConfig(http, bot, config => withValue(config, 'terminal.cwd', path))
            setFolder(path)
          }}
          onDone={() => setPicking(false)}
        />
      ) : null}
      <p className="meta">{t('{bot}’s chats and workstreams work here unless you move a chat or a workstream is given a folder.', { bot: botName })}</p>
    </section>
  )
}
