import { describe, expect, it } from 'vitest'
import { posix, win32 } from 'node:path'
import { SIGNIN_BROWSERS, browserDataDir, browserExe, cookieToSet, copyLocalState, copyLostSignins, devToolsAddress, foundBrowsers, hiddenBrowserArgs, lastUsedProfile, type Computer } from '../src/main/browserSignins'

const chrome = SIGNIN_BROWSERS.find(each => each.id === 'chrome')!

function computer(platform: NodeJS.Platform, files: string[], dirs: string[], env: Record<string, string> = {}): Computer {
  return { platform, home: platform === 'win32' ? 'C:\\Users\\kev' : '/Users/kev', env, isFile: path => files.includes(path), isDir: path => dirs.includes(path) }
}

describe("the user's own browsers on this computer (desktop#1143)", () => {
  it("finds Chrome on a Mac by its profile and its program", () => {
    const data = posix.join('/Users/kev', 'Library', 'Application Support', 'Google', 'Chrome')
    const exe = posix.join('/Applications', 'Google Chrome.app/Contents/MacOS/Google Chrome')
    const mac = computer('darwin', [exe], [data])
    expect(browserDataDir(chrome, mac)).toBe(data)
    expect(browserExe(chrome, mac)).toBe(exe)
    expect(foundBrowsers(mac)).toEqual([{ id: 'chrome', name: 'Google Chrome', dataDir: data, exe }])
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
    expect(args).toContain('--remote-debugging-port=0')
    expect(args).toContain('--remote-debugging-address=127.0.0.1')
    expect(args).toContain('--disable-features=KeychainKeyProviderUserDataDirProtection')
  })

  it('reads the DevTools address the browser writes, and nothing else', () => {
    expect(devToolsAddress('53120\n/devtools/browser/0b1c\n')).toBe('ws://127.0.0.1:53120/devtools/browser/0b1c')
    expect(devToolsAddress('')).toBeNull()
    expect(devToolsAddress('53120\n/devtools/page/1')).toBeNull()
    expect(devToolsAddress('evil.example:80\n/devtools/browser/1')).toBeNull()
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

