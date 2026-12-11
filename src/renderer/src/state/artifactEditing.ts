/**
 * Editing an artifact's original file from In This Chat and the Artifacts
 * page (desktop issue 1043), after the phone's WorkspaceDocumentPolicy
 * (hermes-conduit #4046): the file is saved through the Conduit plugin's
 * workspace routes on its own profile, rooted at its folder, with the
 * version its folder listed when editing began, so a file that changed on
 * the host meanwhile is never written over without asking. Kept copies,
 * files the user sent, a room's stored files and environment files open
 * for reading only.
 */
import { baseName, parentPath, type WorkspaceListing } from './workspace'
import { openablePath, type ArtifactItem } from './artifacts'

/** The plugin's capability for its workspace routes, the save among them. */
export const WORKSPACE_FILES_CAPABILITY = 'workspace-files'

/** `.env`, `.env.*` and `.envrc`: Hermes keeps them to itself, and so does Conduit. */
export function isEnvironmentFile(path: string): boolean {
  const name = baseName(path).toLowerCase()
  return name === '.env' || name.startsWith('.env.') || name === '.envrc'
}

const CONFIG_EXTENSIONS = new Set(['config', 'conf', 'cfg', 'ini', 'json', 'jsonc', 'properties', 'toml', 'yaml', 'yml'])

/** A configuration file: its text stays hidden until shown, and a save asks before replacing it. */
export function isConfiguration(path: string): boolean {
  const name = baseName(path).toLowerCase()
  const dot = name.lastIndexOf('.')
  return isEnvironmentFile(path) || (dot > 0 && CONFIG_EXTENSIONS.has(name.slice(dot + 1)))
}

/** A file a group room keeps for its members (`…/conduit/room-files/<room>/<file>`). */
function isRoomFile(path: string): boolean {
  const at = path.lastIndexOf('/conduit/room-files/')
  if (!path.startsWith('/') || at < 0) return false
  const parts = path.slice(at + '/conduit/room-files/'.length).split('/')
  return parts.length === 2 && !!parts[0] && !!parts[1]
}

/** The path as spelled, its `.` and `..` resolved lexically; symlinks and the host's mappings are Hermes'. */
function normalized(path: string): string {
  const windows = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
  if (!windows && !path.startsWith('/') && !path.startsWith('~/')) return path
  const spelled = windows ? path.replace(/\\/g, '/').toLowerCase() : path
  const parts: string[] = []
  for (const part of spelled.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

/** Whether the original at `path` may be edited here: not an environment file or a room's stored file, however spelled. */
export function canEditPath(path: string): boolean {
  if (isEnvironmentFile(path) || isRoomFile(path)) return false
  const spelled = normalized(path)
  return !isEnvironmentFile(spelled) && !isRoomFile(spelled)
}

/**
 * Whether the viewer offers Edit on an artifact whose whole text it shows: the original, still on this host (a kept
 * copy or another dashboard's row reads only), one Hermes made rather than one the user sent, and not a page.
 */
export function canEditArtifact(item: ArtifactItem, text: { truncated?: boolean } | undefined, elsewhere: boolean): boolean {
  if (elsewhere || !text || text.truncated || item.kind === 'page' || item.source === 'attached') return false
  if (!item.exists || !item.path || openablePath(item) !== item.path) return false
  return canEditPath(item.path)
}

/** The folder a save is rooted at: the file's own. */
export const editRoot = (path: string) => parentPath(path)

/** The file's version (its date, in milliseconds) as its folder lists it: only the exact child of that folder. */
export function editVersion(path: string, listing: WorkspaceListing): number | undefined {
  const name = baseName(path)
  return listing.entries.find(entry => !entry.isDirectory && entry.name === name)?.mtime
}
