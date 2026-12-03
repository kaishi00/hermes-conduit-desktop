import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { callDevTools, copySignins, hiddenBrowserArgs, spawnHidden } from '../src/main/browserSignins'

/** A real Chromium, where one is installed (CONDUIT_TEST_CHROMIUM, or Playwright's): the copy run end to end. */
const EXE = process.env.CONDUIT_TEST_CHROMIUM || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'
const root = typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []

describe.skipIf(!existsSync(EXE) || process.platform !== 'linux')('copying a real profile’s sign-ins (desktop#1143)', () => {
  it("copies a signed-in cookie from the user's browser, and leaves no copy behind", async () => {
    const home = mkdtempSync(join(tmpdir(), 'conduit-signins-test-'))
    try {
      const data = join(home, '.config', 'chromium')
      mkdirSync(data, { recursive: true })
      // The user's browser, signed in to a site: a persistent cookie in its own profile.
      const browser = spawnHidden(EXE, [...hiddenBrowserArgs(data).filter(arg => !arg.startsWith('--disable-features')), ...root])
      const exited = new Promise(resolve => browser.on('exit', resolve))
      await callDevTools(browser, 'Storage.setCookies', { cookies: [{ name: 'sid', value: 'signed-in', domain: '.example.com', path: '/', secure: true, httpOnly: true, expires: Date.now() / 1000 + 86_400 }] }, 20_000)
      await callDevTools(browser, 'Browser.close', {}, 5_000).catch(() => undefined)
      await exited
      const got: { name: string; value: string; domain?: string }[] = []
      const temp = mkdtempSync(join(tmpdir(), 'conduit-signins-temp-'))
      const result = await copySignins({ id: 'chromium', name: 'Chromium', dataDir: data, exe: EXE, locked: false }, { set: async details => void got.push(details) }, temp, root)
      expect(result).toEqual({ ok: true, copied: 1, skipped: 0 })
      expect(got).toMatchObject([{ name: 'sid', value: 'signed-in', domain: '.example.com' }])
      expect(readdirSync(temp)).toEqual([])
      rmSync(temp, { recursive: true, force: true })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 60_000)
})
