import { describe, expect, it, vi } from 'vitest'
import { posix, win32 } from 'node:path'
import { appBoundSignins, copySignins, firefoxCookie, firefoxDefaultProfile, firefoxProfile, SIGNIN_BROWSERS, browserDataDir, browserExe, cookieToSet, copyLocalState, copyLostSignins, foundBrowsers, hiddenBrowserArgs, lastUsedProfile, type Computer } from '../src/main/browserSignins'

const chrome = SIGNIN_BROWSERS.find(each => each.id === 'chrome')!

function computer(platform: NodeJS.Platform, files: string[], dirs: string[], env: Record<string, string> = {}, texts: Record<string, string> = {}): Computer {
  return { platform, home: platform === 'win32' ? 'C:\\Users\\kev' : '/Users/kev', env, isFile: path => files.includes(path), isDir: path => dirs.includes(path), read: path => texts[path] ?? null }
}

describe("the user's own browsers on this computer (desktop#1143)", () => {
  it("finds Chrome on a Mac by its profile and its program", () => {
    const data = posix.join('/Users/kev', 'Library', 'Application Support', 'Google', 'Chrome')
    const exe = posix.join('/Applications', 'Google Chrome.app/Contents/MacOS/Google Chrome')
    const mac = computer('darwin', [exe], [data])
    expect(browserDataDir(chrome, mac)).toBe(data)
    expect(browserExe(chrome, mac)).toBe(exe)
    expect(foundBrowsers(mac)).toEqual([{ id: 'chrome', name: 'Google Chrome', dataDir: data, exe, locked: false }])
  })

  it('finds Edge on Windows under its own folders', () => {
    const edge = SIGNIN_BROWSERS.find(each => each.id === 'edge')!
    const env = { LOCALAPPDATA: 'C:\\Users\\kev\\AppData\\Local', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)' }
    const data = win32.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data')
    const exe = win32.join(env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    const win = computer('win32', [exe], [data], env)
    expect(browserDataDir(edge, win)).toBe(data)
    expect(browserExe(edge, win)).toBe(exe)
  })

  it('finds Chromium on Linux on the PATH', () => {
    const chromium = SIGNIN_BROWSERS.find(each => each.id === 'chromium')!
    const linux = computer('linux', ['/usr/bin/chromium-browser'], ['/home/kev/.config/chromium'], { PATH: '/usr/local/bin:/usr/bin', XDG_CONFIG_HOME: '/home/kev/.config' })
    expect(browserDataDir(chromium, linux)).toBe('/home/kev/.config/chromium')
    expect(browserExe(chromium, linux)).toBe('/usr/bin/chromium-browser')
  })

  it('leaves out a browser with a profile and no program, or a program and no profile', () => {
    const data = posix.join('/Users/kev', 'Library', 'Application Support', 'Google', 'Chrome')
    expect(foundBrowsers(computer('darwin', [], [data]))).toEqual([])
    expect(foundBrowsers(computer('darwin', [posix.join('/Applications', 'Google Chrome.app/Contents/MacOS/Google Chrome')], []))).toEqual([])
  })
})

describe('the copy of the signed-in profile', () => {
  it('takes the profile the browser last used, else Default, and never a path out of the folder', () => {
    expect(lastUsedProfile(JSON.stringify({ profile: { last_used: 'Profile 6' } }))).toBe('Profile 6')
    expect(lastUsedProfile(JSON.stringify({ profile: {} }))).toBe('Default')
    expect(lastUsedProfile('not json')).toBe('Default')
    expect(lastUsedProfile(null)).toBe('Default')
    expect(lastUsedProfile(JSON.stringify({ profile: { last_used: '../../etc' } }))).toBe('Default')
    expect(lastUsedProfile(JSON.stringify({ profile: { last_used: '..' } }))).toBe('Default')
  })

  it("keeps Local State's key and names the one profile Default", () => {
    const state = { os_crypt: { encrypted_key: 'abc' }, profile: { last_used: 'Profile 6', last_active_profiles: ['Profile 6', 'Default'], info_cache: { 'Profile 6': { name: 'Work' }, Default: { name: 'Home' } } } }
    const copied = JSON.parse(copyLocalState(JSON.stringify(state), 'Profile 6'))
    expect(copied.os_crypt).toEqual({ encrypted_key: 'abc' })
    expect(copied.profile).toEqual({ last_used: 'Default', last_active_profiles: ['Default'], info_cache: { Default: { name: 'Work' } } })
  })

  it('starts the hidden browser on the copy, headless, its DevTools on this computer only', () => {
    const args = hiddenBrowserArgs('/tmp/copy')
    expect(args).toContain('--headless=new')
    expect(args).toContain('--user-data-dir=/tmp/copy')
    // A pipe to Conduit alone: a port would let any program on this computer read the copied cookies.
    expect(args).toContain('--remote-debugging-pipe')
    expect(args.some(arg => arg.startsWith('--remote-debugging-port'))).toBe(false)
    expect(args).toContain('--disable-features=KeychainKeyProviderUserDataDirProtection')
  })

  it('counts a copy that came up without its sign-ins as locked (Windows app-bound encryption)', () => {
    expect(copyLostSignins(400, 0)).toBe(true)
    expect(copyLostSignins(400, 39)).toBe(true)
    expect(copyLostSignins(400, 40)).toBe(false)
    expect(copyLostSignins(0, 0)).toBe(false)
    expect(copyLostSignins(3, 1)).toBe(false)
  })
})

describe('a cookie as the bot’s browser takes it', () => {
  it('keeps a domain cookie a domain cookie, and its expiry', () => {
    expect(cookieToSet({ name: 'sid', value: 'v', domain: '.github.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000 })).toEqual({
      url: 'https://github.com/', name: 'sid', value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'lax', domain: '.github.com', expirationDate: 2_000_000_000
    })
  })

  it('keeps a host-only cookie host-only, and a session cookie without an expiry', () => {
    const set = cookieToSet({ name: 'a', value: 'b', domain: 'appleid.apple.com', session: true, expires: -1 })
    expect(set).toEqual({ url: 'http://appleid.apple.com/', name: 'a', value: 'b', path: '/', secure: false, httpOnly: false, sameSite: 'unspecified' })
  })

  it('leaves out a partitioned cookie, which would reach wider than the site set it', () => {
    expect(cookieToSet({ name: 'a', value: 'b', domain: '.x.com', partitionKey: { topLevelSite: 'https://y.com' } })).toBeNull()
    expect(cookieToSet({ name: '', value: 'b', domain: '.x.com' })).toBeNull()
  })
})


describe('Chrome and Edge on Windows lock their sign-ins to themselves (desktop#1143)', () => {
  const appBound = JSON.stringify({ os_crypt: { encrypted_key: 'RFBBUEk', app_bound_encrypted_key: 'QVBQQgE' } })

  it('reads the lock from Local State', () => {
    expect(appBoundSignins(appBound)).toBe(true)
    expect(appBoundSignins(JSON.stringify({ os_crypt: { encrypted_key: 'RFBBUEk' } }))).toBe(false)
    expect(appBoundSignins(null)).toBe(false)
    expect(appBoundSignins('not json')).toBe(false)
  })

  it('finds a locked browser as locked, and copies nothing from it', async () => {
    const data = win32.join('C:\\Users\\kev', 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data')
    const exe = win32.join('C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    const pc = computer('win32', [exe], [data], {}, { [win32.join(data, 'Local State')]: appBound })
    const [edge] = foundBrowsers(pc)
    expect(edge).toMatchObject({ id: 'edge', locked: true })
    const set = vi.fn()
    await expect(copySignins(edge, { set }, '/nowhere')).resolves.toEqual({ ok: false, failure: 'locked' })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('Firefox, whose sign-ins every system can share (desktop#1143)', () => {
  it('takes the install’s default profile, else the one marked default, else the only one', () => {
    const root = '/Users/kev/Library/Application Support/Firefox'
    const both = '[Profile1]\nName=work\nIsRelative=1\nPath=Profiles/b.work\n\n[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/a.default\nDefault=1\n\n[Install4F96D1932A9F858E]\nDefault=Profiles/b.work\nLocked=1\n'
    expect(firefoxDefaultProfile(both, root, 'darwin')).toBe(posix.join(root, 'Profiles', 'b.work'))
    expect(firefoxDefaultProfile('[Profile0]\nIsRelative=1\nPath=Profiles/a.default\nDefault=1\n[Profile1]\nIsRelative=1\nPath=Profiles/b\n', root, 'darwin')).toBe(posix.join(root, 'Profiles', 'a.default'))
    expect(firefoxDefaultProfile('[Profile0]\nIsRelative=0\nPath=/elsewhere/ff\n', root, 'darwin')).toBe('/elsewhere/ff')
    expect(firefoxDefaultProfile('[General]\nVersion=2\n', root, 'darwin')).toBeNull()
    // Windows: profiles.ini writes '/' even there.
    const winRoot = 'C:\\Users\\kev\\AppData\\Roaming\\Mozilla\\Firefox'
    expect(firefoxDefaultProfile('[Install1]\r\nDefault=Profiles/x.default-release\r\n', winRoot, 'win32')).toBe(win32.join(winRoot, 'Profiles', 'x.default-release'))
  })

  it('finds Firefox on Windows by its profile’s cookie store, with no program to start', () => {
    const root = win32.join('C:\\Users\\kev', 'AppData', 'Roaming', 'Mozilla', 'Firefox')
    const profile = win32.join(root, 'Profiles', 'x.default-release')
    const pc = computer('win32', [win32.join(profile, 'cookies.sqlite')], [], {}, { [win32.join(root, 'profiles.ini')]: '[Install1]\nDefault=Profiles/x.default-release\n' })
    expect(firefoxProfile(pc)).toBe(profile)
    expect(foundBrowsers(pc)).toEqual([{ id: 'firefox', name: 'Firefox', dataDir: profile, exe: '', locked: false }])
    expect(firefoxProfile(computer('win32', [], [], {}, { [win32.join(root, 'profiles.ini')]: '[Install1]\nDefault=Profiles/x.default-release\n' }))).toBeNull()

  })

  it('takes the Firefox install whose profile holds a cookie store when several are installed', () => {
    const root = win32.join('C:\\Users\\kev', 'AppData', 'Roaming', 'Mozilla', 'Firefox')
    const esr = win32.join(root, 'Profiles', 'y.default-esr')
    const ini = '[Install1]\nDefault=Profiles/x.default-release\n[Install2]\nDefault=Profiles/y.default-esr\n'
    expect(firefoxProfile(computer('win32', [win32.join(esr, 'cookies.sqlite')], [], {}, { [win32.join(root, 'profiles.ini')]: ini }))).toBe(esr)
  })

  it('takes a live cookie as the bot’s browser does, and leaves out spent, container and partitioned ones', () => {
    const now = Date.UTC(2026, 11, 3)
    const row = { name: 'sid', value: 'v', host: '.github.com', path: '/', expiry: now / 1000 + 3600, isSecure: 1, isHttpOnly: 1, sameSite: 1, originAttributes: '' }
    expect(firefoxCookie(row, now)).toEqual({ name: 'sid', value: 'v', domain: '.github.com', path: '/', expires: now / 1000 + 3600, secure: true, httpOnly: true, sameSite: 'Lax' })
    // Milliseconds, as newer stores keep it.
    expect(firefoxCookie({ ...row, expiry: now + 3_600_000 }, now)?.expires).toBe(now / 1000 + 3600)
    expect(firefoxCookie({ ...row, expiry: now / 1000 - 1 }, now)).toBeNull()
    expect(firefoxCookie({ ...row, originAttributes: '^userContextId=2' }, now)).toBeNull()
    expect(firefoxCookie({ ...row, originAttributes: '^partitionKey=%28https%2Cexample.com%29' }, now)).toBeNull()
    expect(firefoxCookie({ ...row, sameSite: 256 }, now)).not.toHaveProperty('sameSite')
  })

  it('copies a real Firefox cookie store, and leaves no copy behind', async () => {
    const { DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { run(...args: unknown[]): void }; close(): void } }
    const { mkdtempSync, readdirSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const profile = mkdtempSync(posix.join(tmpdir(), 'conduit-ff-profile-'))
    const temp = mkdtempSync(posix.join(tmpdir(), 'conduit-ff-temp-'))
    try {
      const db = new DatabaseSync(posix.join(profile, 'cookies.sqlite'))
      db.exec('CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT \'\', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER, creationTime INTEGER, isSecure INTEGER, isHttpOnly INTEGER, inBrowserElement INTEGER DEFAULT 0, sameSite INTEGER DEFAULT 0, schemeMap INTEGER DEFAULT 0, isPartitionedAttributeSet INTEGER DEFAULT 0)')
      const add = db.prepare('INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure, isHttpOnly, sameSite) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      const later = Math.floor(Date.now() / 1000) + 86_400
      add.run('', 'sid', 'signed-in', '.example.com', '/', later, 1, 1, 0)
      add.run('^userContextId=1', 'work', 'x', '.example.com', '/', later, 1, 1, 0)
      add.run('', 'old', 'x', 'example.com', '/', 1, 0, 0, 0)
      db.close()
      const got: { name: string }[] = []
      const result = await copySignins({ id: 'firefox', name: 'Firefox', dataDir: profile, exe: '', locked: false }, { set: async details => void got.push(details) }, temp)
      expect(result).toEqual({ ok: true, copied: 1, skipped: 0 })
      expect(got).toMatchObject([{ name: 'sid', value: 'signed-in', domain: '.example.com', secure: true, httpOnly: true, sameSite: 'no_restriction' }])
      expect(readdirSync(temp)).toEqual([])
    } finally {
      rmSync(profile, { recursive: true, force: true })
      rmSync(temp, { recursive: true, force: true })
    }
  })
})
