import { describe, expect, it } from 'vitest'
import { canEditArtifact, canEditPath, editVersion, isConfiguration, isEnvironmentFile } from '../src/renderer/src/state/artifactEditing'

// After the phone's WorkspaceDocumentPolicy (hermes-conduit #4046), for desktop issue 1043.
describe('which artifact files can be edited', () => {
  it('never an environment file or a room’s stored file, however the path is spelled', () => {
    expect(canEditPath('/home/me/notes.md')).toBe(true)
    expect(canEditPath('/home/me/.env')).toBe(false)
    expect(canEditPath('/home/me/.env.local')).toBe(false)
    expect(canEditPath('/home/me/.envrc')).toBe(false)
    expect(canEditPath('/home/me/.env/../x/.env')).toBe(false)
    expect(canEditPath('C:\\Users\\me\\.ENV')).toBe(false)
    expect(canEditPath('/srv/hermes/conduit/room-files/room1/plan.md')).toBe(false)
    expect(canEditPath('/srv/hermes/conduit/room-files/room1/sub/plan.md')).toBe(true)
  })

  it('names configuration files, whose text stays hidden and whose save asks first', () => {
    expect(isConfiguration('/a/config.yaml')).toBe(true)
    expect(isConfiguration('/a/package.json')).toBe(true)
    expect(isConfiguration('/a/.env')).toBe(true)
    expect(isConfiguration('/a/notes.md')).toBe(false)
    expect(isEnvironmentFile('/a/.env.production')).toBe(true)
  })

  it('offers Edit only on a whole original on the host', () => {
    const file = { id: 'a', path: '/r/notes.md', name: 'notes.md', kind: 'document', exists: true } as never
    const whole = { truncated: false }
    expect(canEditArtifact(file, whole, false)).toBe(true)
    expect(canEditArtifact(file, whole, true)).toBe(false)
    expect(canEditArtifact(file, { truncated: true }, false)).toBe(false)
    expect(canEditArtifact(file, undefined, false)).toBe(false)
    expect(canEditArtifact({ ...(file as object), source: 'attached' } as never, whole, false)).toBe(false)
    expect(canEditArtifact({ ...(file as object), kind: 'page' } as never, whole, false)).toBe(false)
    // The original is gone and the viewer reads the kept copy: nothing on the host to save over.
    expect(canEditArtifact({ ...(file as object), exists: false, keptPath: '/kept/notes.md' } as never, whole, false)).toBe(false)
    expect(canEditArtifact({ ...(file as object), path: '/r/.env' } as never, whole, false)).toBe(false)
  })

  it('reads the version only from the file’s own row in its folder', () => {
    const listing = { truncated: false, entries: [{ name: 'notes.md', path: '/r/notes.md', isDirectory: false, mtime: 5 }, { name: 'notes.md', path: '/r/notes.md/', isDirectory: true, mtime: 9 }] }
    expect(editVersion('/r/notes.md', listing)).toBe(5)
    expect(editVersion('/r/other.md', listing)).toBeUndefined()
  })
})
