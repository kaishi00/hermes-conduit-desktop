/**
 * Run on this computer, the machine half: what this computer looks like to a
 * Hermes on another machine (its OS, the POSIX shell `device.exec` runs, the
 * home folder in that shell's path form) and the runner for one `device.exec`
 * script. Ported from Hermes Desktop's own client (hermes-agent
 * apps/desktop/electron/user-device/descriptor.ts and executor.ts, MIT, the
 * licence in src/vendor/hermes-shared/LICENSE), so Hermes' device tools find
 * the same shell and the same output rules here as there.
 *
 * `bash -c` (`-lc` for a login shell), stdin piped in, stdout and stderr in
 * one buffer that keeps the last 1 MB, a hard timeout, and a cancel that ends
 * the whole process tree (POSIX: the child's process group; Windows:
 * `taskkill /T /F`). A script that backgrounds a job returns when its shell
 * exits, and the job keeps running.
 */
import { execFile, execFileSync, spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { UserDeviceDescriptor } from '../vendor/hermes-shared/user-device'

/** The last this many bytes of output are kept; earlier output is dropped and `truncated` set. */
export const DEVICE_EXEC_OUTPUT_CAP = 1024 * 1024
export const DEVICE_EXEC_TIMEOUT_EXIT = 124
export const DEVICE_EXEC_CANCEL_EXIT = 130
/** After the shell exits, how long output is still read: a backgrounded job holds the pipe open. */
export const DEVICE_EXEC_DRAIN_MS = 250

export interface DeviceExecSpec {
  shell: string
  command: string
  login: boolean
  /** The shell-form folder to `cd` into first (Git Bash form on Windows). */
  cwd?: string | null
  stdin?: string | null
  timeoutMs: number
  env: NodeJS.ProcessEnv
  /** The native folder the child starts in before any `cd`. */
  spawnCwd: string
  isWindows: boolean
  outputCap?: number
}

export interface DeviceExecOutcome {
  output: string
  exit_code: number
  truncated: boolean
}

export interface RunningDeviceExec {
  done: Promise<DeviceExecOutcome>
  cancel: () => void
}

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`

/** The script with its `cd`: a folder that's gone fails the command instead of running it elsewhere. */
export const scriptFor = (spec: Pick<DeviceExecSpec, 'command' | 'cwd'>) => (spec.cwd ? `cd -- ${quote(spec.cwd)} || exit 126\n${spec.command}` : spec.command)

/** Keeps the most recent `cap` bytes of a stream. */
class TailBuffer {
  private chunks: Buffer[] = []
  private size = 0
  truncated = false
  constructor(private readonly cap: number) {}

  push(chunk: Buffer) {
    this.chunks.push(chunk)
    this.size += chunk.length
    while (this.size > this.cap && this.chunks.length) {
      const excess = this.size - this.cap
      const head = this.chunks[0]!
      this.truncated = true
      if (head.length <= excess) {
        this.chunks.shift()
        this.size -= head.length
      } else {
        this.chunks[0] = head.subarray(excess)
        this.size -= excess
      }
    }
  }

  text(): string {
    const joined = Buffer.concat(this.chunks)
    // A cut can land inside a UTF-8 sequence: skip its continuation bytes.
    let start = 0
    while (this.truncated && start < joined.length && start < 4 && (joined[start]! & 0xc0) === 0x80) start += 1
    return joined.subarray(start).toString('utf8')
  }
}

function killTree(pid: number | undefined, isWindows: boolean) {
  if (!pid) return
  if (isWindows) {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined)
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // The group is already gone.
  }
}

export function runDeviceExec(spec: DeviceExecSpec): RunningDeviceExec {
  const output = new TailBuffer(spec.outputCap ?? DEVICE_EXEC_OUTPUT_CAP)
  const child = spawn(spec.shell, [spec.login ? '-lc' : '-c', scriptFor(spec)], {
    cwd: spec.spawnCwd,
    detached: !spec.isWindows,
    env: spec.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  })
  let ended: { code: number; note: string } | null = null
  let settled = false
  const stop = (code: number, note: string) => {
    if (ended || settled) return
    ended = { code, note }
    killTree(child.pid, spec.isWindows)
  }
  const done = new Promise<DeviceExecOutcome>(resolve => {
    const timer = setTimeout(() => stop(DEVICE_EXEC_TIMEOUT_EXIT, `\n[Command timed out after ${Math.round(spec.timeoutMs / 1000)}s]`), spec.timeoutMs)
    let collect = (chunk: Buffer) => output.push(chunk)
    const settle = (outcome: DeviceExecOutcome) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // A background job may still write to the pipe it inherited: keep draining it, so it never
      // blocks on a full pipe or dies of SIGPIPE, but drop what it says.
      collect = () => undefined
      resolve(outcome)
    }
    const finish = (code: number | null) => {
      const stopped = ended as { code: number; note: string } | null
      settle({ exit_code: stopped ? stopped.code : (code ?? 1), output: stopped ? `${output.text()}${stopped.note}` : output.text(), truncated: output.truncated })
    }
    child.stdout.on('data', chunk => collect(chunk))
    child.stderr.on('data', chunk => collect(chunk))
    child.on('error', error => settle({ exit_code: 127, output: `${output.text()}${error.message}`, truncated: output.truncated }))
    child.on('exit', code => {
      const drain = setTimeout(() => finish(code), DEVICE_EXEC_DRAIN_MS)
      child.once('close', () => {
        clearTimeout(drain)
        finish(code)
      })
    })
  })
  // A script that never reads stdin closes the pipe early; that EPIPE isn't an error.
  child.stdin.on('error', () => undefined)
  child.stdin.end(spec.stdin ?? '')
  return { cancel: () => stop(DEVICE_EXEC_CANCEL_EXIT, '\n[Command cancelled]'), done }
}

/** The host facts the descriptor is made from, passed in so each platform's branch is testable anywhere. */
export interface DescriptorHost {
  platform: NodeJS.Platform
  arch: string
  hostname: string
  username: string
  home: string
  tmpdir: string
  /** `os.release()`: the kernel or NT build. */
  release: string
  /** `os.version()`: on Windows the product name ("Windows 10 Pro"). */
  version: string
  env: NodeJS.ProcessEnv
  appVersion: string
  /** Control from Hermes' downloaded cua-driver, which also lets a remote Hermes see and use the screen. */
  cuaDriver: string | null
  exists: (file: string) => boolean
  readText: (file: string) => string
  run: (file: string, args: string[]) => string
}

export function realDescriptorHost(appVersion: string, cuaDriver: string | null = null): DescriptorHost {
  return {
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    username: os.userInfo().username,
    home: os.homedir(),
    tmpdir: os.tmpdir(),
    release: os.release(),
    version: os.version(),
    env: process.env,
    appVersion,
    cuaDriver,
    exists: file => {
      try {
        return statSync(file).isFile()
      } catch {
        return false
      }
    },
    readText: file => readFileSync(file, 'utf8'),
    run: (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 5000, windowsHide: true })
  }
}

type DeviceOs = UserDeviceDescriptor['os']
export const deviceOs = (platform: NodeJS.Platform): DeviceOs => (platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux')

/** Windows 11 still names itself Windows 10 in its product name; build 22000 and up is 11. */
function windowsVersion(host: DescriptorHost): string {
  const build = Number(host.release.split('.')[2] || 0)
  const product = (host.version || 'Windows').trim()
  return `${build >= 22000 ? product.replace(/^Windows 10\b/, 'Windows 11') : product} (build ${host.release})`
}

function macosVersion(host: DescriptorHost): string {
  try {
    return `macOS ${host.run('sw_vers', ['-productVersion']).trim()}`
  } catch {
    return `macOS (Darwin ${host.release})`
  }
}

function linuxVersion(host: DescriptorHost): string {
  try {
    const pretty = /^PRETTY_NAME=(.*)$/m.exec(host.readText('/etc/os-release'))?.[1] ?? ''
    return pretty.replace(/^["']|["']$/g, '').trim() || `Linux ${host.release}`
  } catch {
    return `Linux ${host.release}`
  }
}

/** Every folder on the host's PATH holding `name`. */
function onPath(host: DescriptorHost, name: string): string[] {
  const windows = host.platform === 'win32'
  const parts = (host.env.PATH ?? host.env.Path ?? '').split(windows ? ';' : ':').filter(Boolean)
  const p = windows ? path.win32 : path.posix
  return parts.map(dir => p.join(dir, name)).filter(host.exists)
}

/**
 * Git Bash: Git for Windows' usual homes, then a git.exe on PATH (whose bash.exe is in
 * `<root>\bin`). A bare `bash.exe` on PATH is never taken: System32's is WSL, not Git Bash.
 */
export function windowsGitBash(host: DescriptorHost): string | null {
  const roots = [host.env.ProgramFiles, host.env['ProgramFiles(x86)'], host.env.ProgramW6432, host.env.LOCALAPPDATA && path.win32.join(host.env.LOCALAPPDATA, 'Programs')]
    .filter((root): root is string => !!root)
    .map(root => path.win32.join(root, 'Git', 'bin', 'bash.exe'))
  const fromGit = onPath(host, 'git.exe').map(git => path.win32.join(path.win32.dirname(path.win32.dirname(git)), 'bin', 'bash.exe'))
  return [...roots, ...fromGit].find(host.exists) ?? null
}

/** Bash, never a bare `/bin/sh`: Hermes' device scripts use `builtin`, `source` and arrays, which dash lacks. */
function posixShell(host: DescriptorHost): string | null {
  return ['/bin/bash', '/usr/bin/bash', '/opt/homebrew/bin/bash'].find(host.exists) ?? onPath(host, 'bash')[0] ?? null
}

/** `C:\Users\me` → `/c/Users/me` on Windows (Git Bash's form); POSIX paths stay as they are. */
export function shellPath(nativePath: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return nativePath
  const match = /^([A-Za-z]):[\\/]?(.*)$/.exec(nativePath)
  if (!match) return nativePath.replace(/\\/g, '/')
  const rest = match[2]!.replace(/\\/g, '/').replace(/\/$/, '')
  return `/${match[1]!.toLowerCase()}${rest ? `/${rest}` : ''}`
}

export interface DeviceFacts {
  descriptor: Omit<UserDeviceDescriptor, 'mode' | 'off_profiles' | 'connection_id'>
  /** The shell `device.exec` spawns, a native path; null when none is installed. */
  shell: string | null
  /** The cua-driver Hermes' computer_use calls by name: its folder goes first on the exec PATH. */
  cuaDriver: string | null
}

export function detectDeviceFacts(host: DescriptorHost, deviceId: string): DeviceFacts {
  const name = deviceOs(host.platform)
  const shell = name === 'windows' ? windowsGitBash(host) : posixShell(host)
  // Hermes speaks to the driver through the shell, so it needs both.
  const cuaDriver = shell ? host.cuaDriver : null
  return {
    shell,
    cuaDriver,
    descriptor: {
      device_id: deviceId,
      os: name,
      os_version: (name === 'windows' ? windowsVersion : name === 'macos' ? macosVersion : linuxVersion)(host),
      arch: host.arch,
      hostname: host.hostname,
      username: host.username,
      home: host.home,
      shell: shell ?? (name === 'windows' ? 'Git Bash (not installed)' : 'bash (not installed)'),
      shell_available: shell !== null,
      cwd: shellPath(host.home, host.platform),
      temp_dir: shellPath(host.tmpdir, host.platform),
      // With the driver Control from Hermes downloaded, Hermes may also see and use the screen.
      computer_use: cuaDriver !== null,
      app_version: host.appVersion
    }
  }
}

/** The environment commands run with: the driver's folder first on PATH, so `cua-driver` names Conduit's copy. */
export function deviceExecEnv(env: NodeJS.ProcessEnv, cuaDriver: string | null): NodeJS.ProcessEnv {
  if (!cuaDriver) return env
  const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH'
  return { ...env, [key]: [path.dirname(cuaDriver), env[key]].filter(Boolean).join(path.delimiter) }
}
