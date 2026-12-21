import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const home = mkdtempSync(join(tmpdir(), 'conduit-app-icon-'))
vi.mock('electron', () => ({
  app: { getPath: () => home, getLocale: () => 'en-US', getPreferredSystemLanguages: () => ['en-US'] },
  nativeTheme: { themeSource: 'system' }
}))

const settingsPath = join(home, 'settings.json')
const saved = () => JSON.parse(readFileSync(settingsPath, 'utf8'))

describe('the saved app icon choice', () => {
  beforeEach(() => writeFileSync(settingsPath, '{}'))

  it('keeps dark as the default and remembers Conduit Mark beside the other settings', async () => {
    const settings = await import('../src/main/settings')
    expect(settings.appIconChoice()).toBe('dark')

    writeFileSync(settingsPath, JSON.stringify({ theme: 'light', language: 'de', lock: true }))
    expect(settings.chooseAppIcon('mark')).toBe('mark')
    expect(settings.appIconChoice()).toBe('mark')
    expect(saved()).toEqual({ theme: 'light', language: 'de', lock: true, appIcon: 'mark' })
  })

  it('keeps light and falls back to dark for an unknown or missing choice', async () => {
    const settings = await import('../src/main/settings')
    settings.chooseAppIcon('light')
    expect(settings.appIconChoice()).toBe('light')
    writeFileSync(settingsPath, JSON.stringify({ appIcon: 'unknown' }))
    expect(settings.appIconChoice()).toBe('dark')
    expect(settings.chooseAppIcon('other' as never)).toBe('dark')
    expect(saved().appIcon).toBe('dark')
  })
})