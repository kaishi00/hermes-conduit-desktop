// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { terminalScope } from '../src/renderer/src/state/terminalPanes'
import {
  readSessions, saveSessions, updateSession, removeSession, recentFolders, tmuxAttachCommand, tmuxCommand,
  readShortcuts, saveShortcuts, singleLine, terminalCommands
} from '../src/renderer/src/state/terminalSessions'

const scope = terminalScope('https://user:password@fixture.invalid/dashboard?key=secret', 'work', '/one')
const other = [
  terminalScope('https://other.invalid/dashboard', 'work', '/one'),
  terminalScope('https://fixture.invalid/dashboard', 'dev', '/one'),
  terminalScope('https://fixture.invalid/dashboard', 'work', '/two'),
  terminalScope('https://fixture.invalid/other', 'work', '/one'),
  null
]

describe('local Code sessions', () => {
  beforeEach(() => localStorage.clear())
  it('remembers local visibility and pins separately from recent shortcuts, only in this scope', () => {
    let state = updateSession(readSessions(scope), 'a', 'visit')
    state = updateSession(state, 'a', 'pin')
    state = updateSession(state, 'b', 'close')
    state = updateSession(state, 'a', 'hide')
    saveSessions(scope, () => state)
    expect(readSessions(scope)).toEqual({ recent: ['b', 'a'], pinned: ['a'], hidden: ['a'], closed: ['b'] })
    for (const key of other) expect(readSessions(key)).toEqual(readSessions(null))
    expect(localStorage.getItem('conduit.codeSessions')).not.toMatch(/password|secret/)
    state = updateSession(state, 'a', 'forget')
    expect(state.hidden).toEqual(['a'])
    expect(state.pinned).toEqual([])
    expect(state.recent).toEqual(['b'])
    expect(updateSession(state, 'a', 'visit').hidden).toEqual([])
    expect(removeSession(state, 'b').closed).toEqual([])
    expect(recentFolders('https://fixture.invalid/dashboard', 'work')).toEqual(['/one'])
    expect(recentFolders('https://fixture.invalid/dashboard', 'dev')).toEqual([])
    expect(recentFolders('https://other.invalid/dashboard', 'work')).toEqual([])
  })
  it('does not revive forgotten entries or erase other workspace changes on a later End', () => {
    const elsewhere = other[2]!
    saveSessions(scope, current => updateSession(current, 'old', 'pin'))
    saveSessions(elsewhere, current => updateSession(current, 'old', 'hide'))
    saveSessions(scope, current => updateSession(current, 'old', 'unpin'))
    saveSessions(scope, current => updateSession(current, 'kept', 'pin'))
    saveSessions(scope, current => updateSession(current, 'ended', 'visit'))
    saveSessions(scope, current => removeSession(current, 'ended'))
    expect(readSessions(scope)).toEqual({ pinned: ['kept'], recent: [], hidden: [], closed: [] })
    expect(readSessions(elsewhere).hidden).toEqual(['old'])
  })
  it('targets an exact existing tmux session and never completes an unsafe name', () => {
    for (const name of ['project-1', 'Build_7', '_', '0', 'a'.repeat(64)]) {
      expect(tmuxAttachCommand(name)).toBe("tmux -N attach-session -t '=" + name + "'")
    }
    for (const bad of ['', 'a'.repeat(65), '-x', ' work', 'work ', 'a b', 'a.b', 'a:b', 'a;b', 'a\n', 'a\r',
      'a\t', 'a\0', 'é', 'work*', '$x', '=name', "a'b", '$(id)', 'tty001', 'ptmx', 'console', 'client-123']) {
      expect(tmuxAttachCommand(bad)).toBeNull()
    }
  })

  it('only builds a named tmux command from a plain identifier', () => {
    expect(tmuxCommand('project-1')).toEqual('tmux new-session -A -s project-1')
    for (const bad of ['', '-x', 'a b', 'a.b', 'a;b', 'a\n', '$x', 'a'.repeat(65)]) expect(tmuxCommand(bad)).toBeNull()
  })
  it('saves edits and deletes in one workspace and preserves intentional trailing space', () => {
    const command = 'tmux attach -t '
    expect(terminalCommands).toEqual(['claude --resume', 'claude --continue', 'tmux ls', 'tmux attach', command])
    expect(saveShortcuts(scope, [{ label: 'First', command }])).toBe(true)
    for (const key of other) expect(readShortcuts(key)).toEqual([])
    const edits = [{ label: 'Edited', command }]
    expect(saveShortcuts(scope, edits)).toBe(true)
    expect(readShortcuts(scope)).toEqual(edits)
    expect(saveShortcuts(scope, [])).toBe(true)
    expect(readShortcuts(scope)).toEqual([])
  })
  it('does not trust invalid or corrupt command storage', () => {
    for (const command of [' ', 'x\nexit', 'a\rb', 'a\tb', 'a\x1bb', 'b\u0085c', 'a\u2028b', 'x'.repeat(1025)]) {
      expect(singleLine(command)).toBe(false)
      expect(saveShortcuts(scope, [{ label: 'test', command }])).toBe(false)
    }
    localStorage.setItem('conduit.codeShortcuts', JSON.stringify({ [scope!]: [{ label: 'bad', command: 'bad\n' }] }))
    expect(readShortcuts(scope)).toEqual([])
    localStorage.setItem('conduit.codeSessions', 'broken')
    expect(readSessions(scope)).toEqual(readSessions(null))
  })
})
