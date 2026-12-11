import { looksLikeSlashCommand } from './slash'
import { isImage, pathForDraft, type WorkspaceEntry } from './workspace'

export interface WorkspaceReference {
  id: string
  path: string
  name: string
  kind: 'file' | 'image' | 'folder'
  profile?: string
}

const dragType = 'application/x-conduit-workspace-reference'
let activeDrag: { token: string; host: string; reference: WorkspaceReference } | undefined

export function startWorkspaceDrag(data: DataTransfer, entry: WorkspaceEntry, host: string, profile?: string) {
  const token = crypto.randomUUID()
  const { name, path } = entry
  const kind = entry.isDirectory ? 'folder' : isImage(name) ? 'image' : 'file'
  activeDrag = { token, host, reference: { id: `${profile ?? ''}\0${path}`, path, name, kind, profile } }
  data.setData(dragType, token)
  data.setData('text/plain', path)
}

export function endWorkspaceDrag() {
  activeDrag = undefined
}

export function isWorkspaceDrag(data: DataTransfer, host: string): boolean {
  return activeDrag?.host === host && data.types.includes(dragType)
}

/**
 * The row this window is dragging, while it is over a drop target: the drag
 * stays live, and no token is read, because `dragover` may not read the data
 * it carries (only its types).
 */
export function draggedWorkspaceReference(data: DataTransfer, host: string): WorkspaceReference | undefined {
  return isWorkspaceDrag(data, host) ? activeDrag?.reference : undefined
}

/** A thumbnail can read a host path, so use the listing's entry from this window's own drag. */
export function droppedWorkspaceReference(data: DataTransfer, host: string): WorkspaceReference | undefined {
  const reference = draggedWorkspaceReference(data, host)
  if (!reference || data.getData(dragType) !== activeDrag?.token) return
  endWorkspaceDrag()
  return reference
}

export function appendWorkspacePaths(text: string, references: readonly WorkspaceReference[]): string {
  if (!references.length) return text
  const paths = references.map(reference => {
    const formatted = pathForDraft(reference.path)
    return looksLikeSlashCommand(formatted) ? `\`${formatted}\`` : formatted
  })
  return [text.trimEnd(), ...paths].filter(Boolean).join('\n')
}
