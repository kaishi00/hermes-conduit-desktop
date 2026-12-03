import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { parseProjects, type Project } from '../state/projects'
import { folderStart, newChatProjects, projectFor } from '../state/projectFolders'
import { baseName } from '../state/workspace'
import { tell } from '../state/dialogs'
import { HeaderMenu, useHeaderMenu, type HeaderMenuItem } from './HeaderMenu'
import { ChooseFolder, ProjectForm } from './NewProjectForm'

/** The composer's chip for the folder a chat works in. */
export interface FolderChip {
  label: string
  open: boolean
  onPick: (chip: DOMRect) => void
}

/**
 * A made chat's folder chip (a Bot Chat's too), in the main window and a
 * chat's own window: it moves the chat to one of its profile's projects, a
 * project made here, or any folder on the Hermes host (Change Folder…).
 * Hermes keeps the folder with the chat and takes it mid-turn, as Move to
 * Project and the phone's Change Folder do. A new chat's chip, which picks
 * where it starts, is the main window's own (desktop#605).
 */
/** Written on each move: the other windows (the main one's Projects filter) hear `storage` and read their trees again. */
export const CHAT_MOVED_KEY = 'conduit.chat-folder-moved'
function tellChatMoved(): void {
  try {
    localStorage.setItem(CHAT_MOVED_KEY, String(Date.now()))
  } catch {
    // The main window reads its tree again when a turn ends.
  }
}

export function useChatFolder({
  on,
  connected,
  host,
  profile,
  cwd,
  title,
  setFolder,
  onMoved
}: {
  /** A made chat is open, its folder movable. */
  on: boolean
  connected: boolean
  host: string
  profile?: string
  cwd?: string
  title?: string
  setFolder: (cwd: string) => Promise<void>
  /** A move landed: the Projects list reads again. */
  onMoved?: () => void
}): { chip?: FolderChip; menus: ReactNode } {
  const [tree, setTree] = useState<{ key: string; list: Project[] } | null>(null)
  const [read, setRead] = useState(0)
  const key = `${host}\n${profile ?? ''}`
  useEffect(() => {
    if (!on || !connected) return
    let live = true
    gateway
      .rpc('projects.tree', profile && profile !== 'default' ? { preview_limit: 0, profile } : { preview_limit: 0 })
      .then(response => live && setTree({ key, list: parseProjects(response, profile) }))
      // A Hermes without projects offers none; Change Folder… still works.
      .catch(() => live && setTree({ key, list: [] }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the host and profile read
  }, [on, connected, key, read])
  const list = tree?.key === key ? tree.list : null
  const menu = useHeaderMenu()
  const [sheet, setSheet] = useState<'folder' | 'project' | null>(null)
  // Another chat opened, or none: the menu and sheets were this one's.
  useEffect(() => {
    setSheet(null)
    menu.setOpen(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOpen is a state setter
  }, [on, key, title])
  const moved = useCallback(() => {
    setRead(n => n + 1)
    onMoved?.()
    tellChatMoved()
  }, [onMoved])
  const moveTo = useCallback(
    async (path: string, place: string) => {
      try {
        await setFolder(path)
        moved()
      } catch (e) {
        void tell(t('Couldn’t move “{title}” to {project}: {reason}', { title: title ?? '', project: place, reason: e instanceof Error ? e.message : String(e) }))
      }
    },
    [setFolder, moved, title]
  )
  if (!on) return { menus: null }
  const shown = projectFor(cwd, list)
  const chip: FolderChip = {
    label: shown?.title ?? (cwd ? baseName(cwd) : t('Change Folder…')),
    open: !!menu.open,
    onPick: rect => menu.setOpen(current => (current ? null : { x: rect.left, y: rect.top - 6, above: true }))
  }
  const items: HeaderMenuItem[] = [
    ...newChatProjects(list ?? []).map(project => ({
      key: project.id,
      label: `${shown?.id === project.id ? '✓ ' : ''}${project.title}`,
      title: project.path,
      onClick: () => (shown?.id === project.id ? undefined : void moveTo(project.path!, project.title))
    })),
    { key: 'new', label: t('New Project…'), onClick: () => setSheet('project') },
    { key: 'folder', label: t('Change Folder…'), title: cwd, onClick: () => setSheet('folder') }
  ]
  const sheetTitle = sheet === 'project' ? t('New Project') : t('Change Folder…')
  const menus = (
    <>
      <HeaderMenu menu={menu} title={t('Project')} items={items} />
      {sheet ? (
        <div className="shortcuts-backdrop" onClick={() => setSheet(null)}>
          <div className="shortcuts-sheet link-sheet new-project-sheet" role="dialog" aria-modal="true" aria-label={sheetTitle} onClick={e => e.stopPropagation()}>
            <header>
              <h2>{sheetTitle}</h2>
            </header>
            {sheet === 'folder' ? (
              <ChooseFolder
                profile={profile}
                current={cwd}
                start={folderStart(cwd, list)}
                onPick={setFolder}
                onDone={done => {
                  setSheet(null)
                  if (done) moved()
                }}
              />
            ) : (
              <ProjectForm
                withProfile={params => (profile && profile !== 'default' ? { ...params, profile } : params)}
                profile={profile}
                start={folderStart(cwd, list)}
                onDone={project => {
                  setSheet(null)
                  if (!project) return
                  setRead(n => n + 1)
                  if (project.path) void moveTo(project.path, project.title)
                }}
              />
            )}
          </div>
        </div>
      ) : null}
    </>
  )
  return { chip, menus }
}
