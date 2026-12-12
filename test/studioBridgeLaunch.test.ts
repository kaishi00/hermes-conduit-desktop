import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { bridgeEntry, findNode, nodeCandidates, workChatEnv } from '../src/main/studio/bridgeLaunch'

const bridge = 'C:\\Program Files\\Conduit\\resources\\studio-mcp.js'
const base = { platform: 'win32' as const, packaged: true, execPath: 'C:\\Program Files\\Conduit\\Conduit.exe', bridge, env: {} }

describe('how an agent starts the Studio bridge', () => {
  it('runs it under Node on Windows when Node is installed, with no env it depends on', () => {
    expect(bridgeEntry({ ...base, node: 'C:\\Program Files\\nodejs\\node.exe' })).toEqual({ command: 'C:\\Program Files\\nodejs\\node.exe', args: [bridge], env: {} })
  })

  it('falls back to the .cmd beside the bridge under cmd.exe, which sets ELECTRON_RUN_AS_NODE itself', () => {
    const e = bridgeEntry({ ...base, node: null, comspec: 'C:\\WINDOWS\\system32\\cmd.exe' })
    expect(e).toEqual({ command: 'C:\\WINDOWS\\system32\\cmd.exe', args: ['/d', '/c', 'C:\\Program Files\\Conduit\\resources\\studio-mcp.cmd'], env: {} })
    expect(bridgeEntry({ ...base, node: null }).command).toBe('C:\\Windows\\System32\\cmd.exe')
  })

  it('keeps STUDIO_* for the apps that pass env', () => {
    expect(bridgeEntry({ ...base, node: 'n.exe', env: { STUDIO_PRODUCTION: 'p1' } }).env).toEqual({ STUDIO_PRODUCTION: 'p1' })
  })

  it('uses Conduit itself as Node on Mac and Linux, and in a dev run', () => {
    expect(bridgeEntry({ ...base, platform: 'darwin', execPath: '/Applications/Conduit.app/Contents/MacOS/Conduit', node: '/usr/bin/node', env: { STUDIO_ENDPOINT: '/e' } })).toEqual({
      command: '/Applications/Conduit.app/Contents/MacOS/Conduit',
      args: [bridge],
      env: { ELECTRON_RUN_AS_NODE: '1', STUDIO_ENDPOINT: '/e' }
    })
    expect(bridgeEntry({ ...base, packaged: false, node: 'C:\\node.exe' }).command).toBe(base.execPath)
  })

  it('looks for Node in its installer folder first, then PATH, once each', () => {
    const files = new Set(['C:\\Program Files\\nodejs\\node.exe', 'C:\\tools\\node.exe'])
    const found = nodeCandidates({ ProgramFiles: 'C:\\Program Files', Path: ['C:\\tools', 'C:\\Program Files\\nodejs\\', 'C:\\none'].join(win32.delimiter) }, f => files.has(f))
    expect(found).toEqual(['C:\\Program Files\\nodejs\\node.exe', 'C:\\tools\\node.exe'])
  })

  it('skips relative and drive-relative PATH folders and an empty ProgramFiles, so the config never names a relative node.exe', () => {
    const found = nodeCandidates({ ProgramFiles: '', Path: ['.', 'bin', '\\foo', 'C:\\tools', '\\\\server\\share\\node'].join(win32.delimiter) }, () => true)
    expect(found).toEqual(['C:\\Program Files\\nodejs\\node.exe', 'C:\\tools\\node.exe', '\\\\server\\share\\node\\node.exe'])
  })

  it('takes the first Node 18 or later that answers', async () => {
    const versions: Record<string, string | null> = { old: 'v16.20.2', broken: null, good: 'v24.18.0', later: 'v22.1.0' }
    expect(await findNode(['old', 'broken', 'good', 'later'], async n => versions[n])).toBe('good')
    expect(await findNode(['old', 'broken'], async n => versions[n])).toBeNull()
  })

  it('checks Node with only the variables a Codex Work chat passes', () => {
    expect(workChatEnv({ Path: 'p', SystemRoot: 'C:\\WINDOWS', USERPROFILE: 'C:\\Users\\Me', ELECTRON_RUN_AS_NODE: '1' })).toEqual({ Path: 'p', SystemRoot: 'C:\\WINDOWS' })
    // Windows' environment answers PATH and Path alike: the variable goes once, as Path
    expect(workChatEnv({ Path: 'p', PATH: 'p' })).toEqual({ Path: 'p' })
    expect(workChatEnv({ PATH: '/usr/bin' })).toEqual({ Path: '/usr/bin' })
  })

  it('ships a launcher that runs the bridge under Conduit.exe one folder up, with CRLF lines for cmd.exe', () => {
    const cmd = readFileSync(join(__dirname, '../resources/studio-mcp.cmd'), 'utf8')
    expect(cmd).toContain('set ELECTRON_RUN_AS_NODE=1\r\n')
    expect(cmd).toContain('"%~dp0..\\Conduit.exe" "%~dp0studio-mcp.js"')
    expect(cmd.split('\n').every(l => l === '' || l.endsWith('\r'))).toBe(true)
    expect(readFileSync(join(__dirname, '../electron-builder.yml'), 'utf8')).toMatch(/filter: \[[^\]]*'studio-mcp\.cmd'/)
  })
})
