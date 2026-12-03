import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { createParams, parseProjects, type Project } from '../state/projects'
import { changePath, childPath, fsListPath, parentPath, parseListing, validName, type WorkspaceEntry } from '../state/workspace'
import { firstListed, HOST_HOME, listedFolder } from '../state/projectFolders'
import { askText } from '../state/dialogs'
import { Icon } from './icons'

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * New Project: a name and a folder on the Hermes host (desktop#40), from the
 * Projects page and from a new chat's Project chip (desktop#605). Browse
 * opens Finder or Explorer while the dashboard runs on this computer, and
 * the host's own folders otherwise, or when Hermes can't see the folder
 * picked (a Hermes in Docker).
 */
export function ProjectForm({
  withProfile,
  profile,
  start,
  onDone
}: {
  withProfile: (p: Record<string, unknown>) => Record<string, unknown>
  /** The profile the project goes to, for Hermes' listings. */
  profile?: string | null
  /** Where the host's folders open. */
  start: string
  onDone: (project: Project | null) => void
}) {
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useAlive()
  const { browsing, setBrowsing, local, browse } = useBrowse(profile, setFolder, setError)
  const ready = !!name.trim() && !!folder.trim() && !busy
  async function create() {
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const response = (await gateway.rpc('projects.create', withProfile(createParams(name, folder)))) as { project?: Record<string, unknown> }
      const made = parseProjects(response?.project ? [response.project] : [])[0]
      onDone(made ?? null)
    } catch (e) {
      if (!alive.current) return
      setError(reason(e))
      setBusy(false)
    }
  }
  return (
    <form
      className="project-form"
      onSubmit={e => {
        e.preventDefault()
        void create()
      }}
    >
      <input autoFocus aria-label={t('Project name')} placeholder={t('Project name')} value={name} onChange={e => setName(e.target.value)} />
      <div className="project-folder-row">
        <input
          aria-label={t('Folder on the Hermes host')}
          placeholder={t('Folder on the Hermes host')}
          value={folder}
          onChange={e => setFolder(e.target.value)}
        />
        <button type="button" className="secondary" aria-expanded={local ? undefined : browsing} onClick={() => void browse()}>
          {t('Browse…')}
        </button>
      </div>
      {browsing ? (
        <HostFolders
          profile={profile}
          start={folder.trim() || start}
          onPick={path => {
            setFolder(path)
            setError(null)
            setBrowsing(false)
          }}
        />
      ) : null}
      {error ? <div className="meta project-error">{error}</div> : null}
      <div className="project-form-actions">
        <button type="button" className="secondary" onClick={() => onDone(null)}>
          {t('Cancel')}
        </button>
        <button type="submit" className="primary" disabled={!ready}>
          {busy ? t('Creating…') : t('Create')}
        </button>
      </div>
    </form>
  )
}

function useAlive() {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  return alive
}

/**
 * Browse…: Finder or Explorer while the dashboard runs on this computer,
 * keeping a folder only once Hermes lists it (trying each spelling, a WSL
 * one too), and the host's own folders otherwise, or when Hermes can't see
 * the folder picked (a Hermes in Docker).
 */
function useBrowse(profile: string | null | undefined, onFolder: (path: string) => void, onError: (error: string | null) => void) {
  const [browsing, setBrowsing] = useState(false)
  const [local, setLocal] = useState(false)
  const alive = useAlive()
  useEffect(() => {
    void window.conduit
      .hostIsThisComputer()
      .then(on => alive.current && setLocal(on))
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once as the form opens, again at each click
  }, [])
  // One Browse at a time: the check can wait on a lookup, and a second click meanwhile would ask for a second dialog.
  const browsingNow = useRef(false)
  async function browseOnce() {
    onError(null)
    // Asked at the click, not only as the form opened: a name that points back here takes a lookup (desktop issue 763).
    const here = await window.conduit.hostIsThisComputer().catch(() => false)
    if (!alive.current) return
    setLocal(here)
    if (!here) return setBrowsing(open => !open)
    const spellings = await window.conduit.pickLocalFolder().catch(() => null)
    if (!spellings || !alive.current) return
    const seen = await firstListed(spellings, path => gateway.http('GET', fsListPath(path, profile)).then(parseListing))
    if (!alive.current) return
    if (seen) {
      onFolder(seen)
      setBrowsing(false)
      return
    }
    onError(t('Hermes can’t see that folder. Choose it from the host’s folders instead.'))
    setBrowsing(true)
  }
  async function browse() {
    if (browsingNow.current) return
    browsingNow.current = true
    try {
      await browseOnce()
    } finally {
      browsingNow.current = false
    }
  }
  return { browsing, setBrowsing, local, browse }
}

/**
 * Change Folder: the open chat's folder on the Hermes host, typed or picked
 * with Browse as New Project's is (the composer's folder chip). `onPick` does
 * the move and throws Hermes' refusal, which shows here.
 */
export function ChooseFolder({
  profile,
  current,
  start,
  onPick,
  onDone
}: {
  profile?: string | null
  /** The chat's folder now. */
  current?: string
  /** Where the host's folders open. */
  start: string
  onPick: (path: string) => Promise<void>
  /** Closes the sheet: true once the chat moved. */
  onDone: (moved: boolean) => void
}) {
  const [folder, setFolder] = useState(current ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useAlive()
  const { browsing, setBrowsing, local, browse } = useBrowse(profile, setFolder, setError)
  const picked = folder.trim()
  const ready = !!picked && picked !== current?.trim() && !busy
  async function move() {
    if (!ready) return
    setBusy(true)
    setError(null)
    // A folder Hermes can't list isn't one it can work in: say so here, rather than move to it.
    const seen = await gateway
      .http('GET', fsListPath(picked, profile))
      .then(parseListing)
      .then(() => true)
      .catch(() => false)
    if (!alive.current) return
    if (!seen) {
      setError(t('Hermes can’t see that folder. Choose it from the host’s folders instead.'))
      setBusy(false)
      return
    }
    try {
      await onPick(picked)
      if (alive.current) onDone(true)
    } catch (e) {
      if (!alive.current) return
      setError(reason(e))
      setBusy(false)
    }
  }
  return (
    <form
      className="project-form"
      onSubmit={e => {
        e.preventDefault()
        void move()
      }}
    >
      <div className="project-folder-row">
        <input
          autoFocus
          aria-label={t('Folder on the Hermes host')}
          placeholder={t('Folder on the Hermes host')}
          value={folder}
          onChange={e => setFolder(e.target.value)}
        />
        <button type="button" className="secondary" aria-expanded={local ? undefined : browsing} onClick={() => void browse()}>
          {t('Browse…')}
        </button>
      </div>
      {browsing ? (
        <HostFolders
          profile={profile}
          start={picked || start}
          onPick={path => {
            setFolder(path)
            setError(null)
            setBrowsing(false)
          }}
        />
      ) : null}
      {error ? <div className="meta project-error">{error}</div> : null}
      <div className="project-form-actions">
        <button type="button" className="secondary" onClick={() => onDone(false)}>
          {t('Cancel')}
        </button>
        <button type="submit" className="primary" disabled={!ready}>
          {t('Use This Folder')}
        </button>
      </div>
    </form>
  )
}

/**
 * The Hermes host's folders, through Hermes' own listing, as the phone's
 * New Project picker shows them: into a folder, out to the one holding it,
 * a New Folder made through the plugin's workspace route, and Use This
 * Folder. A listing that answers after a later one was asked for is dropped.
 */
export function HostFolders({ profile, start, onPick }: { profile?: string | null; start: string; onPick: (path: string) => void }) {
  const [path, setPath] = useState(start || HOST_HOME)
  const [folders, setFolders] = useState<WorkspaceEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const asked = useRef(0)
  const list = async (at: string) => {
    const ticket = ++asked.current
    setFolders(null)
    setError(null)
    try {
      const listing = parseListing(await gateway.http('GET', fsListPath(at, profile)))
      if (ticket !== asked.current) return
      setFolders(listing.entries.filter(entry => entry.isDirectory).sort((a, b) => a.name.localeCompare(b.name)))
      // Hermes names the home folder it listed through its entries' paths.
      const shown = listedFolder(at, listing.entries.map(entry => entry.path), parentPath)
      if (shown !== at) setPath(shown)
    } catch (e) {
      if (ticket !== asked.current) return
      setFolders([])
      setError(reason(e))
    }
  }
  useEffect(() => {
    void list(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the folder shown as it changes
  }, [path])
  const up = parentPath(path)
  // `~` until Hermes names the home folder's path: a project keeps a real path.
  const settled = !!path && path !== HOST_HOME
  // The home folder listed, and empty: Hermes named no path in it, so say why nothing here can be chosen (#3473).
  const homeEmpty = path === HOST_HOME && folders !== null && !error
  const homeEmptyLine = t("Your Hermes host's home folder has no folders. Type a folder's path instead.")
  const makeFolder = async () => {
    const name = (await askText(t('New folder name')))?.trim()
    if (!name || !settled) return
    if (!validName(name)) return setError(t('That name can’t be used.'))
    try {
      await gateway.http('POST', changePath('mkdir', profile), { root: path, path, name })
      setPath(childPath(path, name))
    } catch (e) {
      setError(reason(e))
      void list(path)
    }
  }
  return (
    <div className="host-folders" role="group" aria-label={t('Folder on the Hermes host')}>
      <div className="host-folders-path" title={path}>
        {path || '…'}
      </div>
      <div className="host-folders-list">
        {up && up !== path ? (
          <button type="button" className="host-folder" onClick={() => setPath(up)}>
            <Icon name="back" /> {t('Back')}
          </button>
        ) : null}
        {folders === null ? <div className="meta">{t('Loading…')}</div> : null}
        {folders?.map(entry => (
          <button type="button" key={entry.path} className="host-folder" onClick={() => setPath(entry.path)}>
            <Icon name="folder" /> {entry.name}
          </button>
        ))}
      </div>
      {error ? <div className="meta project-error">{error}</div> : null}
      {homeEmpty ? (
        <div className="meta" id="host-folders-home-empty">
          {homeEmptyLine}
        </div>
      ) : null}
      <div className="project-form-actions">
        <button type="button" className="secondary" disabled={!settled} onClick={() => void makeFolder()}>
          {t('New Folder')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!settled}
          aria-describedby={homeEmpty ? 'host-folders-home-empty' : undefined}
          onClick={() => onPick(path)}
        >
          {t('Use This Folder')}
        </button>
      </div>
    </div>
  )
}
