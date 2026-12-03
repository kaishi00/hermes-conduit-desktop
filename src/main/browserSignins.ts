/**
 * A bot's browser signed in where the user is signed in in their own browser on this computer (desktop#1143,
 * Eric 2026-12-03). The shared browser can't show a passkey prompt on a Mac, and Google turns away a browser
 * inside an app; the user's own Chrome, Edge or Brave has neither problem. So, when the user asks, the sites
 * they're signed in to there are copied into the bot's browser.
 *
 * Read on this computer, not the Hermes host's: Conduit for desktop runs where the user browses, and Hermes may
 * be elsewhere. The way it's read follows Hermes Desktop's (apps/desktop/electron/preview-signins.ts and
 * hermes_cli/browser_preview_signins.py, MIT): nothing here decrypts a cookie. The user's own browser, launched
 * hidden on a copy of its profile, decrypts its own store with the system's keychain, and its cookies are read
 * from it over the DevTools protocol (Storage.getCookies), on a pipe to Conduit alone, never a port. The copy holds the cookie store alone and is deleted
 * as soon as they're read; the values go from that browser straight into the bot's session.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type { Readable, Writable } from 'node:stream'

/** A Chromium browser whose sign-ins can be copied, where it keeps them and where its program is. */
export interface SigninBrowser {
  id: 'chrome' | 'edge' | 'brave' | 'chromium'
  name: string
  mac: { support: string[]; app: string }
  windows: { data: string[]; exe: string[] }
  linux: { config: string; bins: string[] }
}

export const SIGNIN_BROWSERS: readonly SigninBrowser[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    mac: { support: ['Google', 'Chrome'], app: 'Google Chrome.app/Contents/MacOS/Google Chrome' },
    windows: { data: ['Google', 'Chrome', 'User Data'], exe: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
    linux: { config: 'google-chrome', bins: ['google-chrome', 'google-chrome-stable'] }
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    mac: { support: ['Microsoft Edge'], app: 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
    windows: { data: ['Microsoft', 'Edge', 'User Data'], exe: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
    linux: { config: 'microsoft-edge', bins: ['microsoft-edge', 'microsoft-edge-stable'] }
  },
  {
    id: 'brave',
    name: 'Brave',
    mac: { support: ['BraveSoftware', 'Brave-Browser'], app: 'Brave Browser.app/Contents/MacOS/Brave Browser' },
    windows: { data: ['BraveSoftware', 'Brave-Browser', 'User Data'], exe: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'] },
    linux: { config: 'BraveSoftware/Brave-Browser', bins: ['brave-browser', 'brave'] }
  },
  {
    id: 'chromium',
    name: 'Chromium',
    mac: { support: ['Chromium'], app: 'Chromium.app/Contents/MacOS/Chromium' },
    windows: { data: ['Chromium', 'User Data'], exe: ['Chromium', 'Application', 'chrome.exe'] },
    linux: { config: 'chromium', bins: ['chromium', 'chromium-browser'] }
  }
]

/** What this computer looks like, for finding a browser: passed in so it can be tested on any system. */
export interface Computer {
  platform: NodeJS.Platform
  home: string
  env: Record<string, string | undefined>
  isFile(path: string): boolean
  isDir(path: string): boolean
}

/** A browser found on this computer: its profile folder and its program. */
export interface FoundBrowser {
  id: SigninBrowser['id']
  name: string
  dataDir: string
  exe: string
}

/** Where `browser` keeps its profiles on this computer, or null when it has none. */
export function browserDataDir(browser: SigninBrowser, computer: Computer): string | null {
  const { platform, home, env } = computer
  const join = pathsOf(platform).join
  let dir: string
  if (platform === 'darwin') dir = join(home, 'Library', 'Application Support', ...browser.mac.support)
  else if (platform === 'win32') dir = join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), ...browser.windows.data)
  else dir = join(env.XDG_CONFIG_HOME || join(home, '.config'), ...browser.linux.config.split('/'))
  return computer.isDir(dir) ? dir : null
}

/** Where `browser`'s program is on this computer, or null. */
export function browserExe(browser: SigninBrowser, computer: Computer): string | null {
  const { platform, home, env } = computer
  const { join, delimiter } = pathsOf(platform)
  let candidates: string[]
  if (platform === 'darwin') candidates = ['/Applications', join(home, 'Applications')].map(root => join(root, browser.mac.app))
  else if (platform === 'win32') {
    const roots = [env.PROGRAMFILES || 'C:\\Program Files', env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', env.LOCALAPPDATA || join(home, 'AppData', 'Local')]
    candidates = roots.map(root => join(root, ...browser.windows.exe))
  } else {
    const path = (env.PATH || '/usr/bin:/usr/local/bin').split(delimiter).filter(Boolean)
    candidates = browser.linux.bins.flatMap(bin => [...path.map(dir => join(dir, bin)), join('/opt', bin, bin), join('/snap/bin', bin)])
  }
  return candidates.find(path => computer.isFile(path)) ?? null
}

/** The path rules of the computer's own system, whatever system reads them (the tests run each on any). */
function pathsOf(platform: NodeJS.Platform): typeof posix {
  return platform === 'win32' ? win32 : posix
}

/** The browsers on this computer with both a profile and a program: the ones whose sign-ins can be copied. */
export function foundBrowsers(computer: Computer): FoundBrowser[] {
  const found: FoundBrowser[] = []
  for (const browser of SIGNIN_BROWSERS) {
    const dataDir = browserDataDir(browser, computer)
    const exe = dataDir && browserExe(browser, computer)
    if (dataDir && exe) found.push({ id: browser.id, name: browser.name, dataDir, exe })
  }
  return found
}

/** The profile folder the browser last used (Local State's profile.last_used), else Default: where the user is signed in. */
export function lastUsedProfile(localState: string | null): string {
  try {
    const last = (JSON.parse(localState ?? '') as { profile?: { last_used?: unknown } }).profile?.last_used
    return typeof last === 'string' && /^[\w .-]+$/.test(last) && last !== '.' && last !== '..' ? last : 'Default'
  } catch {
    return 'Default'
  }
}

/**
 * Local State for the copy: the copy has one profile, Default, holding the source profile's cookies. Local State
 * also holds the key Windows and Linux encrypt the cookie store with, which is why it's copied at all.
 */
export function copyLocalState(localState: string, sourceProfile: string): string {
  try {
    const state = JSON.parse(localState) as { profile?: { last_used?: string; info_cache?: Record<string, unknown>; last_active_profiles?: string[] } }
    if (state.profile) {
      const info = state.profile.info_cache?.[sourceProfile]
      state.profile.last_used = 'Default'
      state.profile.last_active_profiles = ['Default']
      if (state.profile.info_cache) state.profile.info_cache = info ? { Default: info } : {}
    }
    return JSON.stringify(state)
  } catch {
    return localState
  }
}

/** A cookie as the DevTools protocol gives it. */
export interface DevToolsCookie {
  name: string
  value: string
  domain: string
  path?: string
  expires?: number
  httpOnly?: boolean
  secure?: boolean
  session?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
  partitionKey?: unknown
}

/** A cookie as Electron's cookies.set takes it. */
export interface CookieSet {
  url: string
  name: string
  value: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  domain?: string
  expirationDate?: number
}

const SAME_SITE: Record<string, CookieSet['sameSite']> = { Lax: 'lax', None: 'no_restriction', Strict: 'strict' }

/**
 * Electron's cookies.set details for one cookie, or null for one the bot's browser can't hold as the site set
 * it: a partitioned (CHIPS) cookie set unpartitioned would go to every site that embeds its own.
 */
export function cookieToSet(cookie: DevToolsCookie): CookieSet | null {
  if (!cookie?.name || !cookie.domain || typeof cookie.value !== 'string' || cookie.partitionKey) return null
  const host = cookie.domain.replace(/^\./, '')
  const path = cookie.path || '/'
  const set: CookieSet = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${path}`,
    name: cookie.name,
    value: cookie.value,
    path,
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly),
    sameSite: (cookie.sameSite && SAME_SITE[cookie.sameSite]) || 'unspecified'
  }
  // A leading dot is a domain cookie; a host-only cookie leaves `domain` out (giving it would widen it to subdomains).
  if (cookie.domain.startsWith('.')) set.domain = cookie.domain
  if (!cookie.session && typeof cookie.expires === 'number' && cookie.expires > 0) set.expirationDate = cookie.expires
  return set
}

/**
 * Whether the copy came up signed out though the profile had sign-ins: a browser that can't decrypt a cookie
 * deletes it at start, and Chrome and Edge on Windows lock their cookies to their own profile folder
 * (app-bound encryption), as Hermes Desktop found too. Fewer than a tenth left is a copy that lost them.
 */
export function copyLostSignins(copied: number, read: number): boolean {
  return copied > 0 && read < Math.max(1, copied * 0.1)
}

/** Why sign-ins couldn't be copied, in words for the user. */
export type SigninsFailure = 'not-found' | 'in-use' | 'locked' | 'no-start' | 'timeout' | 'failed'

export type SigninsResult = { ok: true; copied: number; skipped: number } | { ok: false; failure: SigninsFailure; detail?: string }

/** How long the hidden browser has to start and answer. */
const START_MS = 20_000
const READ_MS = 15_000

/**
 * The flags the hidden browser starts with: nothing of its own runs, and its DevTools answer on the pipe Conduit
 * started it with, never a port, so no other program on this computer can ask it for the copied cookies.
 */
export function hiddenBrowserArgs(dir: string): string[] {
  return [
    '--headless=new',
    `--user-data-dir=${dir}`,
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    // Chrome on a Mac otherwise keys a copy's cookies apart from its own folder's and deletes the copied ones at start.
    '--disable-features=KeychainKeyProviderUserDataDirProtection',
    'about:blank'
  ]
}

/** A store the browser has open and won't share: SQLite finds it locked or busy, or Windows won't let it be opened. */
function heldShut(error: unknown): boolean {
  return /locked|busy|EBUSY|unable to open/i.test(String(error))
}

/** Copies a SQLite store as it stands, a browser that has it open included, by SQLite's own backup. */
async function backupStore(from: string, to: string): Promise<void> {
  try {
    const sqlite = (await import('node:sqlite')) as unknown as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => { close(): void }; backup?: (db: unknown, path: string) => Promise<number> }
    if (typeof sqlite.backup === 'function') {
      const db = new sqlite.DatabaseSync(from, { readOnly: true })
      try {
        await sqlite.backup(db, to)
        return
      } finally {
        db.close()
      }
    }
  } catch (error) {
    // A store the running browser holds shut (Chrome and Edge on Windows: SQLite can't even open it) can't be read
    // any way: say so rather than copy half of it.
    if (heldShut(error)) throw error
  }
  copyFileSync(from, to)
  if (existsSync(`${from}-wal`)) copyFileSync(`${from}-wal`, `${to}-wal`)
}

/** How many of a cookie store's cookies haven't run out: what the copy should come up with. */
async function liveCookieRows(store: string): Promise<number> {
  try {
    const sqlite = (await import('node:sqlite')) as unknown as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => { prepare(sql: string): { get(...args: unknown[]): unknown }; close(): void } }
    const db = new sqlite.DatabaseSync(store, { readOnly: true })
    try {
      // Chromium counts microseconds from 1601; 0 is a cookie that ends with the browser.
      const now = (Date.now() / 1000 + 11_644_473_600) * 1_000_000
      const row = db.prepare('SELECT count(*) AS n FROM cookies WHERE expires_utc = 0 OR expires_utc > ?').get(now) as { n?: number } | undefined
      return Number(row?.n) || 0
    } finally {
      db.close()
    }
  } catch (error) {
    // A copy SQLite can't count is a torn one: copying it on would report "not signed in" for a profile that is.
    throw new Error(`The copied cookie store can’t be read: ${String(error)}`)
  }
}

/** The copy of `browser`'s signed-in profile the hidden browser opens: Local State and the cookie store, nothing else. */
async function copyProfile(found: FoundBrowser, dir: string): Promise<{ rows: number }> {
  const localStatePath = join(found.dataDir, 'Local State')
  const localState = existsSync(localStatePath) ? readFileSync(localStatePath, 'utf8') : null
  const profile = lastUsedProfile(localState)
  const source = join(found.dataDir, profile)
  // Where the store is in the profile, it goes in the copy: a browser reads the one place its release keeps it.
  const within = [['Network', 'Cookies'], ['Cookies']].find(parts => existsSync(join(source, ...parts)))
  if (!within) return { rows: 0 }
  const store = join(source, ...within)
  if (localState) writeFileSync(join(dir, 'Local State'), copyLocalState(localState, profile), { mode: 0o600 })
  const copied = join(dir, 'Default', ...within)
  mkdirSync(join(copied, '..'), { recursive: true, mode: 0o700 })
  await backupStore(store, copied)
  return { rows: await liveCookieRows(copied) }
}

let lastCall = 0

/**
 * One DevTools command to a browser started with --remote-debugging-pipe: written to its fd 3, answered on its
 * fd 4, each message ending in a NUL. Rejects with "no-start" if the browser exits or can't run, "timeout" past `ms`.
 */
export function callDevTools(child: ChildProcess, method: string, params: object, ms: number): Promise<unknown> {
  const input = child.stdio[3] as Writable | null | undefined
  const output = child.stdio[4] as Readable | null | undefined
  return new Promise((resolve, reject) => {
    if (!input || !output || child.exitCode !== null) return reject(new Error('no-start'))
    const id = ++lastCall
    let buffered = Buffer.alloc(0)
    const finish = (error: Error | null, result?: unknown) => {
      clearTimeout(timer)
      output.off('data', onData)
      output.off('error', onEnd)
      input.off('error', onEnd)
      child.off('exit', onEnd)
      child.off('error', onEnd)
      if (error) reject(error)
      else resolve(result)
    }
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk])
      for (let end = buffered.indexOf(0); end !== -1; end = buffered.indexOf(0)) {
        const text = buffered.subarray(0, end).toString('utf8')
        buffered = buffered.subarray(end + 1)
        try {
          const message = JSON.parse(text) as { id?: number; result?: unknown; error?: { message?: string } }
          if (message.id !== id) continue
          return message.error ? finish(new Error(message.error.message || `${method} failed`)) : finish(null, message.result)
        } catch {
          // Not a message of ours.
        }
      }
    }
    const onEnd = () => finish(new Error('no-start'))
    const timer = setTimeout(() => finish(new Error('timeout')), ms)
    output.on('data', onData)
    output.once('error', onEnd)
    // A write that breaks (the browser's end of fd 3 gone) ends the call as no-start now, not when the timeout runs out (desktop#1162).
    input.once('error', onEnd)
    child.once('exit', onEnd)
    child.once('error', onEnd)
    input.write(`${JSON.stringify({ id, method, params })}\0`)
  })
}

/** Starts a browser with its DevTools on a pipe (hiddenBrowserArgs), its failures held for callDevTools to report. */
export function spawnHidden(exe: string, args: readonly string[]): ChildProcess {
  const child = spawn(exe, [...args], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true })
  child.on('error', () => undefined)
  // A pipe that breaks (the browser gone mid-write or mid-read) ends the call as no-start, never the app.
  ;(child.stdio[3] as Writable | null)?.on('error', () => undefined)
  ;(child.stdio[4] as Readable | null)?.on('error', () => undefined)
  return child
}

/** A browser told to stop, given a moment to let go of its files. */
async function stopped(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(resolve => child.once('exit', resolve))
  child.kill()
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3_000))])
}

/** Where the cookies go: the bot's session, as Electron's cookies.set takes them. */
export interface CookieJar {
  set(details: CookieSet): Promise<void>
}

/**
 * Copies the sign-ins of `found`, the user's own browser on this computer, into `jar`, a bot's browser. The
 * user asked for it (Settings › Browser & this computer, or the passkey note), naming the browser.
 */
export async function copySignins(found: FoundBrowser, jar: CookieJar, tempRoot: string, extraArgs: readonly string[] = []): Promise<SigninsResult> {
  let dir: string | null = null
  let child: ChildProcess | null = null
  try {
    dir = mkdtempSync(join(tempRoot, 'conduit-signins-'))
    let rows: number
    try {
      ;({ rows } = await copyProfile(found, dir))
    } catch (error) {
      // Only a store the browser holds is one quitting it frees; a full disk or a refused folder isn't.
      return { ok: false, failure: heldShut(error) ? 'in-use' : 'failed', detail: String(error) }
    }
    if (rows === 0) return { ok: true, copied: 0, skipped: 0 }
    child = spawnHidden(found.exe, [...hiddenBrowserArgs(dir), ...extraArgs])
    let cookies: DevToolsCookie[]
    try {
      const result = (await callDevTools(child, 'Storage.getCookies', {}, START_MS + READ_MS)) as { cookies?: DevToolsCookie[] } | undefined
      cookies = result?.cookies ?? []
    } catch (error) {
      const why = String(error)
      return { ok: false, failure: why.includes('no-start') ? 'no-start' : why.includes('timeout') ? 'timeout' : 'failed', detail: why }
    }
    if (copyLostSignins(rows, cookies.length)) return { ok: false, failure: 'locked' }
    let copied = 0
    let skipped = 0
    for (const cookie of cookies) {
      const details = cookieToSet(cookie)
      if (!details) {
        skipped++
        continue
      }
      try {
        await jar.set(details)
        copied++
      } catch {
        skipped++
      }
    }
    return { ok: true, copied, skipped }
  } catch (error) {
    return { ok: false, failure: 'failed', detail: String(error) }
  } finally {
    if (child) await stopped(child)
    if (dir) await removeCopy(dir)
  }
}

/** The copy holds the user's cookies: it goes as soon as they're read, tried again while the browser lets go of it. */
async function removeCopy(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 9) console.warn(`Conduit couldn’t delete the copied cookie store at ${dir}: ${String(error)}`)
      else await new Promise(resolve => setTimeout(resolve, 300))
    }
  }
}

/** This computer, as foundBrowsers reads it. */
export function thisComputer(home: string): Computer {
  const is = (path: string, dir: boolean) => {
    try {
      const stat = statSync(path)
      return dir ? stat.isDirectory() : stat.isFile()
    } catch {
      return false
    }
  }
  return { platform: process.platform, home, env: process.env, isFile: path => is(path, false), isDir: path => is(path, true) }
}
