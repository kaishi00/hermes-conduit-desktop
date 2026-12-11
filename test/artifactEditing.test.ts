import { describe, expect, it } from 'vitest'
import { canEditPath, editVersion, isConfiguration, isEnvironmentFile } from '../src/renderer/src/state/artifactEditing'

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

  it('reads the version only from the file’s own row in its folder', () => {
    const listing = { truncated: false, entries: [{ name: 'notes.md', path: '/r/notes.md', isDirectory: false, mtime: 5 }, { name: 'notes.md', path: '/r/notes.md/', isDirectory: true, mtime: 9 }] }
    expect(editVersion('/r/notes.md', listing)).toBe(5)
    expect(editVersion('/r/other.md', listing)).toBeUndefined()
  })
})
