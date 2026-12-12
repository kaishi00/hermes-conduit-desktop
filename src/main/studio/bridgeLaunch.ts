// How an agent on this computer starts Studio's MCP bridge (resources/studio-mcp.js).
//
// On Windows the add-once config can't count on its env table: the Codex app's Work chats start MCP servers
// with only a handful of system variables and drop the config's env, so Conduit.exe never sees
// ELECTRON_RUN_AS_NODE, starts as the app, finds Conduit running and quits before answering initialize.
// So on Windows the bridge runs under Node 18+ when it's installed, else through studio-mcp.cmd beside it,
// which sets the variable itself; neither needs env. The bridge finds Studio through the home folder's copy
// of the address, and STUDIO_* stays in env for the apps that do pass it.
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { win32 } from 'node:path'
import { atLeast, parseVersion } from './codex'

export const MIN_NODE = [18, 0, 0] as const

export interface BridgeEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

/** The variables the Codex app's Work chats give an MCP server: a launcher that works with these works there. */
export function workChatEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keep = ['LOCALAPPDATA', 'PATHEXT', 'SHELL', 'SystemDrive', 'SystemRoot', 'TEMP', 'TMP']
  const path = env.Path ?? env.PATH
  return { ...Object.fromEntries(keep.flatMap(k => (env[k] ? [[k, env[k]!]] : []))), ...(path ? { Path: path } : {}) }
}

/** Where node.exe may be on a Windows PC (Windows paths, wherever this runs): Node's installer (and nvm-windows' link) first, then PATH. */
export function nodeCandidates(env: NodeJS.ProcessEnv = process.env, exists: (f: string) => boolean = existsSync): string[] {
  // only folders with a drive or a share: a relative or drive-relative one (`.`, `\\foo`) would put a path in the
  // config that the agent resolves from its own folder or drive
  const dirs = [win32.join(env.ProgramFiles || 'C:\\Program Files', 'nodejs'), ...(env.Path ?? env.PATH ?? '').split(win32.delimiter)].filter(d => /^([a-z]:[\\/]|\\\\)/i.test(d))
  const out: string[] = []
  for (const dir of dirs) {
    let file = win32.join(dir, 'node.exe')
    if (!exists(file)) continue
    // fnm puts each shell's Node in a folder of its own that goes away with the shell: name the version's file
    if (/fnm_multishells/i.test(file))
      try {
        file = realpathSync(file)
      } catch {
        continue
      }
    out.push(file)
  }
  return [...new Set(out)]
}

export function nodeVersion(node: string): Promise<string | null> {
  return new Promise(done => {
    execFile(node, ['--version'], { env: workChatEnv(), timeout: 10_000, windowsHide: true }, (err, out) => done(err ? null : String(out).trim()))
  })
}

/** The first Node 18+ that answers with only the variables a Work chat passes (a shim that needs more is skipped). */
export async function findNode(candidates = nodeCandidates(), version = nodeVersion): Promise<string | null> {
  for (const node of candidates) {
    const text = await version(node)
    const v = text ? parseVersion(text) : null
    if (v && atLeast(v, MIN_NODE)) return node
  }
  return null
}

/**
 * The bridge's launch entry. `env` holds what Studio would pass (STUDIO_*); on Windows, for the installed app,
 * the entry works without it: Node when found, else the .cmd beside the bridge under cmd.exe.
 */
export function bridgeEntry(o: { platform: NodeJS.Platform; packaged: boolean; execPath: string; bridge: string; node: string | null; env: Record<string, string>; comspec?: string }): BridgeEntry {
  if (o.platform === 'win32' && o.packaged) {
    if (o.node) return { command: o.node, args: [o.bridge], env: o.env }
    const launcher = win32.join(win32.dirname(o.bridge), 'studio-mcp.cmd')
    return { command: o.comspec || 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/c', launcher], env: o.env }
  }
  return { command: o.execPath, args: [o.bridge], env: { ELECTRON_RUN_AS_NODE: '1', ...o.env } }
}
